import type { Database } from "bun:sqlite";
import { immediate } from "./db.ts";
import { fail } from "./errors.ts";

export interface OutboxOptions {
  readonly now?: () => number;
  readonly maxAttempts?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

export interface ClaimOptions {
  readonly limit: number;
  readonly leaseMs: number;
}

export interface Lease {
  readonly eventId: number;
  readonly txId: number;
  readonly stream: string;
  readonly type: string;
  readonly payload: unknown;
  readonly attempt: number;
  readonly fencingToken: number;
  readonly leaseExpiresAt: number;
}

export interface DeadLetter {
  readonly eventId: number;
  readonly stream: string;
  readonly type: string;
  readonly payload: unknown;
  readonly attempts: number;
  readonly lastError: string;
}

export interface OutboxStats {
  readonly pending: number;
  readonly leased: number;
  readonly delivered: number;
  readonly dead: number;
}

interface EventRow {
  readonly id: number;
  readonly tx_id: number;
  readonly stream: string;
  readonly type: string;
  readonly payload: string;
  readonly status: string;
  readonly attempts: number;
  readonly available_at: number;
  readonly lease_owner: string | null;
  readonly lease_token: number | null;
  readonly lease_expires_at: number | null;
  readonly last_error: string | null;
}

const CLAIMABLE_SQL = `
SELECT * FROM outbox
WHERE (status = 'pending' AND available_at <= ?1)
   OR (status = 'leased' AND lease_expires_at <= ?1)
ORDER BY id
LIMIT ?2`;

export class Outbox {
  readonly #db: Database;
  readonly #now: () => number;
  readonly #maxAttempts: number;
  readonly #baseBackoffMs: number;
  #nextToken = 1;

  constructor(db: Database, options: OutboxOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? Date.now;
    this.#maxAttempts = options.maxAttempts ?? 5;
    this.#baseBackoffMs = options.baseBackoffMs ?? 1_000;
  }

  claim(workerId: string, options: ClaimOptions): ReadonlyArray<Lease> {
    if (!Number.isInteger(options.limit) || options.limit < 1)
      fail("VALIDATION", "limit must be a positive integer");
    if (!Number.isInteger(options.leaseMs) || options.leaseMs < 1)
      fail("VALIDATION", "leaseMs must be a positive integer");
    const now = this.#now();
    const claimable = this.#db
      .query<EventRow, [number, number]>(CLAIMABLE_SQL)
      .all(now, options.limit);
    return claimable.map((row) => this.#lease(row, workerId, now, options.leaseMs));
  }

  #lease(row: EventRow, workerId: string, now: number, leaseMs: number): Lease {
    const token = this.#nextToken++;
    const leaseExpiresAt = now + leaseMs;
    this.#db
      .query(
        `UPDATE outbox SET status = 'leased', attempts = attempts + 1, lease_owner = ?,
           lease_token = ?, lease_expires_at = ? WHERE id = ?`,
      )
      .run(workerId, token, leaseExpiresAt, row.id);
    return {
      eventId: row.id,
      txId: row.tx_id,
      stream: row.stream,
      type: row.type,
      payload: JSON.parse(row.payload),
      attempt: row.attempts + 1,
      fencingToken: token,
      leaseExpiresAt,
    };
  }

  #current(eventId: number, fencingToken: number): EventRow {
    const row = this.#db
      .query<EventRow, [number]>("SELECT * FROM outbox WHERE id = ?")
      .get(eventId);
    if (!row) return fail("UNKNOWN_EVENT", `event ${eventId} does not exist`);
    if (row.status !== "leased")
      fail("STALE_LEASE", `fencing token ${fencingToken} no longer owns event ${eventId}`);
    return row;
  }

  ack(eventId: number, fencingToken: number): void {
    immediate(this.#db, () => {
      this.#current(eventId, fencingToken);
      this.#db
        .query(
          `UPDATE outbox SET status = 'delivered', lease_owner = NULL, lease_expires_at = NULL
           WHERE id = ?`,
        )
        .run(eventId);
    });
  }

  nack(eventId: number, fencingToken: number, error: string): "retry" | "dead" {
    return immediate(this.#db, () => {
      const row = this.#current(eventId, fencingToken);
      if (row.attempts > this.#maxAttempts) {
        this.#db
          .query(
            `UPDATE outbox SET status = 'dead', last_error = ?, lease_owner = NULL,
               lease_expires_at = NULL WHERE id = ?`,
          )
          .run(error, eventId);
        return "dead";
      }
      const backoff = this.#baseBackoffMs * 2 ** (row.attempts - 1);
      this.#db
        .query(
          `UPDATE outbox SET status = 'pending', last_error = ?, available_at = ?,
             lease_owner = NULL, lease_expires_at = NULL WHERE id = ?`,
        )
        .run(error, this.#now() + backoff, eventId);
      return "retry";
    });
  }

  deadLetters(): ReadonlyArray<DeadLetter> {
    return this.#db
      .query<EventRow, []>("SELECT * FROM outbox WHERE status = 'dead' ORDER BY id")
      .all()
      .map((row) => ({
        eventId: row.id,
        stream: row.stream,
        type: row.type,
        payload: JSON.parse(row.payload),
        attempts: row.attempts,
        lastError: row.last_error ?? "",
      }));
  }

  stats(): OutboxStats {
    const rows = this.#db
      .query<{ status: string; n: number }, []>(
        "SELECT status, COUNT(*) AS n FROM outbox GROUP BY status",
      )
      .all();
    const count = (status: string) => rows.find((row) => row.status === status)?.n ?? 0;
    return {
      pending: count("pending"),
      leased: count("leased"),
      delivered: count("delivered"),
      dead: count("dead"),
    };
  }
}
