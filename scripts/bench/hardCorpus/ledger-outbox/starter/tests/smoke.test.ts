import { expect, test } from "bun:test";
import { Ledger, Outbox, openStore } from "../src/index.ts";

const setup = () => {
  const db = openStore(":memory:");
  const ledger = new Ledger(db);
  ledger.createAccount({ id: "cash", currency: "USD", allowNegative: true });
  ledger.createAccount({ id: "alice", currency: "USD" });
  return { ledger, outbox: new Outbox(db) };
};

test("posts a balanced transaction", () => {
  const { ledger } = setup();
  const result = ledger.post({
    idempotencyKey: "k1",
    entries: [
      { account: "cash", amount: -100 },
      { account: "alice", amount: 100 },
    ],
  });
  expect(result.replayed).toBe(false);
  expect(ledger.balance("alice")).toBe(100);
});

test("claims and acks an outbox event", () => {
  const { ledger, outbox } = setup();
  ledger.post({
    idempotencyKey: "k2",
    entries: [
      { account: "cash", amount: -5 },
      { account: "alice", amount: 5 },
    ],
    events: [{ stream: "alice", type: "credited", payload: { amount: 5 } }],
  });
  const [lease] = outbox.claim("worker-1", { limit: 10, leaseMs: 30_000 });
  expect(lease?.type).toBe("credited");
  outbox.ack(lease!.eventId, lease!.fencingToken);
  expect(outbox.stats().delivered).toBe(1);
});
