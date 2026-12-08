import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger, LedgerError, Outbox, openStore } from "../src/index.ts";

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof LedgerError) return error.code;
    throw error;
  }
  return "no error";
};

const setup = () => {
  const db = openStore(":memory:");
  const ledger = new Ledger(db, { now: () => 1_000 });
  ledger.createAccount({ id: "cash", currency: "USD", allowNegative: true });
  ledger.createAccount({ id: "alice", currency: "USD" });
  ledger.createAccount({ id: "bob", currency: "USD" });
  ledger.createAccount({ id: "eur-pool", currency: "EUR", allowNegative: true });
  ledger.createAccount({ id: "alice-eur", currency: "EUR" });
  return { db, ledger, outbox: new Outbox(db, { now: () => 1_000 }) };
};

const fund = (ledger: Ledger, account: string, amount: number, key = `fund-${account}`) =>
  ledger.post({
    idempotencyKey: key,
    entries: [
      { account: "cash", amount: -amount },
      { account, amount },
    ],
  });

describe("double-entry posting", () => {
  test("balanced posting moves money between accounts", () => {
    const { ledger } = setup();
    fund(ledger, "alice", 500);
    ledger.post({
      idempotencyKey: "t1",
      entries: [
        { account: "alice", amount: -200 },
        { account: "bob", amount: 200 },
      ],
    });
    expect(ledger.balance("alice")).toBe(300);
    expect(ledger.balance("bob")).toBe(200);
    expect(ledger.balance("cash")).toBe(-500);
  });

  test("unbalanced posting is rejected and leaves no trace", () => {
    const { ledger, outbox } = setup();
    expect(
      codeOf(() =>
        ledger.post({
          idempotencyKey: "u1",
          entries: [
            { account: "cash", amount: -10 },
            { account: "alice", amount: 9 },
          ],
          events: [{ stream: "s", type: "x", payload: {} }],
        }),
      ),
    ).toBe("UNBALANCED");
    expect(ledger.balance("alice")).toBe(0);
    expect(outbox.stats().pending).toBe(0);
  });

  test("each currency must balance on its own", () => {
    const { ledger } = setup();
    expect(
      codeOf(() =>
        ledger.post({
          idempotencyKey: "fx-bad",
          entries: [
            { account: "cash", amount: -100 },
            { account: "alice-eur", amount: 100 },
          ],
        }),
      ),
    ).toBe("UNBALANCED");
    const ok = ledger.post({
      idempotencyKey: "fx-ok",
      entries: [
        { account: "cash", amount: -100 },
        { account: "alice", amount: 100 },
        { account: "eur-pool", amount: -90 },
        { account: "alice-eur", amount: 90 },
      ],
    });
    expect(ok.replayed).toBe(false);
    expect(ledger.balance("alice-eur")).toBe(90);
  });

  test("a later leg that overdraws rolls back every earlier leg", () => {
    const { ledger, outbox } = setup();
    fund(ledger, "alice", 50);
    expect(
      codeOf(() =>
        ledger.post({
          idempotencyKey: "over",
          entries: [
            { account: "cash", amount: 100 },
            { account: "bob", amount: 0 + 25 },
            { account: "alice", amount: -125 },
          ],
          events: [{ stream: "alice", type: "debited", payload: { n: 1 } }],
        }),
      ),
    ).toBe("INSUFFICIENT_FUNDS");
    expect(ledger.balance("alice")).toBe(50);
    expect(ledger.balance("bob")).toBe(0);
    expect(ledger.balance("cash")).toBe(-50);
    expect(outbox.stats()).toEqual({ pending: 0, leased: 0, delivered: 0, dead: 0 });
  });

  test("the same account may appear twice; the net change is what is checked", () => {
    const { ledger } = setup();
    fund(ledger, "alice", 10);
    ledger.post({
      idempotencyKey: "net",
      entries: [
        { account: "alice", amount: 30 },
        { account: "alice", amount: -35 },
        { account: "bob", amount: 5 },
      ],
    });
    expect(ledger.balance("alice")).toBe(5);
  });

  test("rejects zero, fractional and unsafe amounts and single-entry postings", () => {
    const { ledger } = setup();
    const post = (amount: number) =>
      codeOf(() =>
        ledger.post({
          idempotencyKey: `bad-${amount}`,
          entries: [
            { account: "cash", amount: -amount },
            { account: "alice", amount },
          ],
        }),
      );
    expect(post(0)).toBe("VALIDATION");
    expect(post(1.5)).toBe("VALIDATION");
    expect(post(2 ** 53)).toBe("VALIDATION");
    expect(
      codeOf(() =>
        ledger.post({ idempotencyKey: "one", entries: [{ account: "alice", amount: 1 }] }),
      ),
    ).toBe("VALIDATION");
  });

  test("unknown accounts and duplicate accounts are reported by code", () => {
    const { ledger } = setup();
    expect(
      codeOf(() =>
        ledger.post({
          idempotencyKey: "ghost",
          entries: [
            { account: "cash", amount: -1 },
            { account: "ghost", amount: 1 },
          ],
        }),
      ),
    ).toBe("UNKNOWN_ACCOUNT");
    expect(codeOf(() => ledger.createAccount({ id: "alice", currency: "USD" }))).toBe(
      "DUPLICATE_ACCOUNT",
    );
    expect(codeOf(() => ledger.createAccount({ id: "x", currency: "usd" }))).toBe("VALIDATION");
  });

  test("transaction() returns postings in entry order", () => {
    const { ledger } = setup();
    const { txId } = fund(ledger, "bob", 7);
    expect(ledger.transaction(txId)).toEqual({
      id: txId,
      memo: null,
      postings: [
        { account: "cash", amount: -7 },
        { account: "bob", amount: 7 },
      ],
    });
    expect(ledger.transaction(9999)).toBeNull();
  });
});

describe("idempotency", () => {
  const payload = {
    idempotencyKey: "pay-1",
    memo: "rent",
    entries: [
      { account: "cash", amount: -40 },
      { account: "alice", amount: 40 },
    ],
    events: [{ stream: "alice", type: "credited", payload: { amount: 40, meta: { a: 1, b: 2 } } }],
  };

  test("replaying the same payload returns the original transaction and posts nothing", () => {
    const { ledger, outbox } = setup();
    const first = ledger.post(payload);
    const second = ledger.post(payload);
    expect(second).toEqual({ txId: first.txId, replayed: true, eventIds: first.eventIds });
    expect(ledger.balance("alice")).toBe(40);
    expect(outbox.stats().pending).toBe(1);
  });

  test("key order inside objects does not change the payload hash", () => {
    const { ledger } = setup();
    const first = ledger.post(payload);
    const reordered = ledger.post({
      events: [
        { payload: { meta: { b: 2, a: 1 }, amount: 40 }, type: "credited", stream: "alice" },
      ],
      entries: [
        { amount: -40, account: "cash" },
        { amount: 40, account: "alice" },
      ],
      memo: "rent",
      idempotencyKey: "pay-1",
    });
    expect(reordered.replayed).toBe(true);
    expect(reordered.txId).toBe(first.txId);
  });

  test("same key with a different amount is a conflict, not a replay", () => {
    const { ledger } = setup();
    ledger.post(payload);
    const changed = {
      ...payload,
      entries: [
        { account: "cash", amount: -41 },
        { account: "alice", amount: 41 },
      ],
    };
    expect(codeOf(() => ledger.post(changed))).toBe("IDEMPOTENCY_CONFLICT");
    expect(ledger.balance("alice")).toBe(40);
  });

  test("same key with a different memo or event payload is a conflict", () => {
    const { ledger } = setup();
    ledger.post(payload);
    expect(codeOf(() => ledger.post({ ...payload, memo: "rent!" }))).toBe("IDEMPOTENCY_CONFLICT");
    expect(
      codeOf(() =>
        ledger.post({
          ...payload,
          events: [{ stream: "alice", type: "credited", payload: { amount: 40 } }],
        }),
      ),
    ).toBe("IDEMPOTENCY_CONFLICT");
  });

  test("a failed post does not burn its idempotency key", () => {
    const { ledger } = setup();
    const transfer = {
      idempotencyKey: "retry-me",
      entries: [
        { account: "alice", amount: -30 },
        { account: "bob", amount: 30 },
      ],
    };
    expect(codeOf(() => ledger.post(transfer))).toBe("INSUFFICIENT_FUNDS");
    fund(ledger, "alice", 30);
    expect(ledger.post(transfer).replayed).toBe(false);
    expect(ledger.balance("bob")).toBe(30);
  });

  test("replays are detected across separate connections to one file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ledger-")), "ledger.db");
    const a = new Ledger(openStore(path));
    a.createAccount({ id: "cash", currency: "USD", allowNegative: true });
    a.createAccount({ id: "alice", currency: "USD" });
    const b = new Ledger(openStore(path));
    const first = a.post(payload);
    expect(b.post(payload)).toEqual({ ...first, replayed: true });
    expect(codeOf(() => b.post({ ...payload, memo: "other" }))).toBe("IDEMPOTENCY_CONFLICT");
  });
});
