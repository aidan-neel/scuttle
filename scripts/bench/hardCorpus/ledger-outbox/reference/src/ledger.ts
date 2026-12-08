import type { Database } from "bun:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { immediate } from "./db.ts";
import { fail } from "./errors.ts";

export interface Entry {
  readonly account: string;
  readonly amount: number;
}

export interface OutboxEventInput {
  readonly stream: string;
  readonly type: string;
  readonly payload: unknown;
}

export interface PostInput {
  readonly idempotencyKey: string;
  readonly memo?: string;
  readonly entries: ReadonlyArray<Entry>;
  readonly events?: ReadonlyArray<OutboxEventInput>;
}

export interface PostResult {
  readonly txId: number;
  readonly replayed: boolean;
  readonly eventIds: ReadonlyArray<number>;
}

export interface AccountInput {
  readonly id: string;
  readonly currency: string;
  readonly allowNegative?: boolean;
}

export interface TransactionView {
  readonly id: number;
  readonly memo: string | null;
  readonly postings: ReadonlyArray<Entry>;
}

interface AccountRow {
  readonly id: string;
  readonly currency: string;
  readonly allow_negative: number;
  readonly balance: number;
}

const CURRENCY = /^[A-Z]{3}$/;

const validate = (input: PostInput) => {
  const key = input.idempotencyKey;
  if (typeof key !== "string" || key.length === 0 || key.length > 200)
    fail("VALIDATION", "idempotencyKey must be a non-empty string of at most 200 characters");
  if (!Array.isArray(input.entries) || input.entries.length < 2)
    fail("VALIDATION", "a transaction needs at least two entries");
  for (const entry of input.entries) {
    if (typeof entry.account !== "string" || entry.account.length === 0)
      fail("VALIDATION", "entry.account must be a non-empty string");
    if (!Number.isSafeInteger(entry.amount) || entry.amount === 0)
      fail("VALIDATION", `entry amount for ${entry.account} must be a non-zero safe integer`);
  }
  for (const event of input.events ?? []) {
    if (typeof event.stream !== "string" || event.stream.length === 0)
      fail("VALIDATION", "event.stream must be a non-empty string");
    if (typeof event.type !== "string" || event.type.length === 0)
      fail("VALIDATION", "event.type must be a non-empty string");
  }
};

export class Ledger {
  readonly #db: Database;
  readonly #now: () => number;

  constructor(db: Database, options: { readonly now?: () => number } = {}) {
    this.#db = db;
    this.#now = options.now ?? Date.now;
  }

  createAccount(input: AccountInput): void {
    if (typeof input.id !== "string" || input.id.length === 0)
      fail("VALIDATION", "account id must be a non-empty string");
    if (!CURRENCY.test(input.currency))
      fail("VALIDATION", "currency must be a three-letter upper-case code");
    immediate(this.#db, () => {
      const existing = this.#db.query("SELECT id FROM accounts WHERE id = ?").get(input.id);
      if (existing) fail("DUPLICATE_ACCOUNT", `account ${input.id} already exists`);
      this.#db
        .query("INSERT INTO accounts (id, currency, allow_negative) VALUES (?, ?, ?)")
        .run(input.id, input.currency, input.allowNegative ? 1 : 0);
    });
  }

  balance(accountId: string): number {
    const row = this.#db
      .query<AccountRow, [string]>("SELECT * FROM accounts WHERE id = ?")
      .get(accountId);
    if (!row) return fail("UNKNOWN_ACCOUNT", `account ${accountId} does not exist`);
    return row.balance;
  }

  transaction(txId: number): TransactionView | null {
    const tx = this.#db
      .query<{ id: number; memo: string | null }, [number]>(
        "SELECT id, memo FROM transactions WHERE id = ?",
      )
      .get(txId);
    if (!tx) return null;
    const postings = this.#db
      .query<{ account: string; amount: number }, [number]>(
        "SELECT account_id AS account, amount FROM postings WHERE tx_id = ? ORDER BY id",
      )
      .all(txId);
    return { id: tx.id, memo: tx.memo, postings };
  }

  post(input: PostInput): PostResult {
    validate(input);
    const payloadHash = sha256Hex(
      canonicalJson({
        memo: input.memo ?? null,
        entries: input.entries,
        events: input.events ?? [],
      }),
    );
    return immediate(this.#db, () => {
      const prior = this.#db
        .query<{ id: number; payload_hash: string }, [string]>(
          "SELECT id, payload_hash FROM transactions WHERE idempotency_key = ?",
        )
        .get(input.idempotencyKey);
      if (prior) {
        if (prior.payload_hash !== payloadHash)
          fail(
            "IDEMPOTENCY_CONFLICT",
            `idempotency key ${input.idempotencyKey} was used with a different payload`,
          );
        const eventIds = this.#db
          .query<{ id: number }, [number]>("SELECT id FROM outbox WHERE tx_id = ? ORDER BY id")
          .all(prior.id)
          .map((row) => row.id);
        return { txId: prior.id, replayed: true, eventIds };
      }
      return this.#apply(input, payloadHash);
    });
  }

  #apply(input: PostInput, payloadHash: string): PostResult {
    const accounts = new Map<string, AccountRow>();
    for (const entry of input.entries) {
      if (accounts.has(entry.account)) continue;
      const row = this.#db
        .query<AccountRow, [string]>("SELECT * FROM accounts WHERE id = ?")
        .get(entry.account);
      if (!row) fail("UNKNOWN_ACCOUNT", `account ${entry.account} does not exist`);
      accounts.set(entry.account, row as AccountRow);
    }
    const sums = new Map<string, number>();
    const deltas = new Map<string, number>();
    for (const entry of input.entries) {
      const currency = accounts.get(entry.account)!.currency;
      sums.set(currency, (sums.get(currency) ?? 0) + entry.amount);
      deltas.set(entry.account, (deltas.get(entry.account) ?? 0) + entry.amount);
    }
    for (const [currency, total] of sums) {
      if (total !== 0) fail("UNBALANCED", `${currency} entries sum to ${total}, not 0`);
    }
    for (const [accountId, delta] of deltas) {
      const row = accounts.get(accountId)!;
      const next = row.balance + delta;
      if (!Number.isSafeInteger(next)) fail("VALIDATION", `balance of ${accountId} overflows`);
      if (next < 0 && row.allow_negative === 0)
        fail("INSUFFICIENT_FUNDS", `account ${accountId} would go negative`);
    }
    const now = this.#now();
    const tx = this.#db
      .query<{ id: number }, [string, string, string | null, number]>(
        "INSERT INTO transactions (idempotency_key, payload_hash, memo, created_at) VALUES (?, ?, ?, ?) RETURNING id",
      )
      .get(input.idempotencyKey, payloadHash, input.memo ?? null, now)!;
    const posting = this.#db.query(
      "INSERT INTO postings (tx_id, account_id, amount) VALUES (?, ?, ?)",
    );
    for (const entry of input.entries) posting.run(tx.id, entry.account, entry.amount);
    const update = this.#db.query("UPDATE accounts SET balance = balance + ? WHERE id = ?");
    for (const [accountId, delta] of deltas) update.run(delta, accountId);
    const insertEvent = this.#db.query<{ id: number }, [number, string, string, string, number]>(
      "INSERT INTO outbox (tx_id, stream, type, payload, available_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
    );
    const eventIds = (input.events ?? []).map(
      (event) =>
        insertEvent.get(tx.id, event.stream, event.type, canonicalJson(event.payload), now)!.id,
    );
    return { txId: tx.id, replayed: false, eventIds };
  }
}
