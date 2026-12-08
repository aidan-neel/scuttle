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

const clock = (start = 10_000) => {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
};

const tempDb = () => join(mkdtempSync(join(tmpdir(), "outbox-")), "ledger.db");

let seq = 0;
const seed = (ledger: Ledger, events: ReadonlyArray<{ stream: string; type: string }>) =>
  ledger.post({
    idempotencyKey: `seed-${++seq}`,
    entries: [
      { account: "a", amount: -1 },
      { account: "b", amount: 1 },
    ],
    events: events.map((event, i) => ({ ...event, payload: { i } })),
  });

const setup = (path = ":memory:", options: { maxAttempts?: number } = {}) => {
  const time = clock();
  const db = openStore(path);
  const ledger = new Ledger(db, { now: time.now });
  ledger.createAccount({ id: "a", currency: "USD", allowNegative: true });
  ledger.createAccount({ id: "b", currency: "USD", allowNegative: true });
  const outbox = new Outbox(db, {
    now: time.now,
    baseBackoffMs: 100,
    maxBackoffMs: 1_000,
    ...options,
  });
  return { db, ledger, outbox, time };
};

describe("leasing", () => {
  test("events are only visible to claim after their transaction commits", () => {
    const { ledger, outbox } = setup();
    const { eventIds } = seed(ledger, [{ stream: "acct-1", type: "opened" }]);
    const [lease] = outbox.claim("w1", { limit: 10, leaseMs: 1_000 });
    expect(lease?.eventId).toBe(eventIds[0]);
    expect(lease?.payload).toEqual({ i: 0 });
    expect(lease?.attempt).toBe(1);
  });

  test("a stream hands out one event at a time, in order", () => {
    const { ledger, outbox } = setup();
    seed(ledger, [
      { stream: "s1", type: "a" },
      { stream: "s1", type: "b" },
      { stream: "s2", type: "c" },
    ]);
    const first = outbox.claim("w1", { limit: 10, leaseMs: 1_000 });
    expect(first.map((l) => l.type)).toEqual(["a", "c"]);
    expect(outbox.claim("w2", { limit: 10, leaseMs: 1_000 })).toEqual([]);
    outbox.ack(first[0]!.eventId, first[0]!.fencingToken);
    expect(outbox.claim("w2", { limit: 10, leaseMs: 1_000 }).map((l) => l.type)).toEqual(["b"]);
  });

  test("limit caps the number of leases per claim", () => {
    const { ledger, outbox } = setup();
    seed(
      ledger,
      Array.from({ length: 6 }, (_, i) => ({ stream: `s${i}`, type: "t" })),
    );
    expect(outbox.claim("w1", { limit: 4, leaseMs: 1_000 })).toHaveLength(4);
    expect(outbox.claim("w1", { limit: 4, leaseMs: 1_000 })).toHaveLength(2);
  });

  test("an unexpired lease is never handed to a second worker", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [{ stream: "s", type: "t" }]);
    outbox.claim("w1", { limit: 1, leaseMs: 5_000 });
    time.advance(4_999);
    expect(outbox.claim("w2", { limit: 1, leaseMs: 5_000 })).toEqual([]);
  });

  test("fencing tokens strictly increase across claims", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [
      { stream: "s1", type: "t" },
      { stream: "s2", type: "t" },
    ]);
    const a = outbox.claim("w1", { limit: 2, leaseMs: 100 });
    time.advance(100);
    const b = outbox.claim("w2", { limit: 2, leaseMs: 100 });
    const tokens = [...a, ...b].map((l) => l.fencingToken);
    expect(tokens).toEqual([...tokens].sort((x, y) => x - y));
    expect(new Set(tokens).size).toBe(4);
  });

  test("fencing tokens are unique across two Outbox instances on one file", () => {
    const path = tempDb();
    const { ledger } = setup(path);
    seed(ledger, [
      { stream: "s1", type: "t" },
      { stream: "s2", type: "t" },
    ]);
    const one = new Outbox(openStore(path));
    const two = new Outbox(openStore(path));
    const a = one.claim("w1", { limit: 1, leaseMs: 60_000 });
    const b = two.claim("w2", { limit: 1, leaseMs: 60_000 });
    expect(a[0]!.eventId).not.toBe(b[0]!.eventId);
    expect(b[0]!.fencingToken).toBeGreaterThan(a[0]!.fencingToken);
  });

  test("rejects a non-positive limit or lease", () => {
    const { outbox } = setup();
    expect(codeOf(() => outbox.claim("w", { limit: 0, leaseMs: 10 }))).toBe("VALIDATION");
    expect(codeOf(() => outbox.claim("w", { limit: 1, leaseMs: 0 }))).toBe("VALIDATION");
  });
});

describe("fencing against stale workers", () => {
  test("a worker whose lease was taken over cannot ack or nack", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [{ stream: "s", type: "t" }]);
    const [stale] = outbox.claim("slow", { limit: 1, leaseMs: 1_000 });
    time.advance(1_000);
    const [fresh] = outbox.claim("fast", { limit: 1, leaseMs: 1_000 });
    expect(fresh?.eventId).toBe(stale?.eventId);
    expect(fresh?.attempt).toBe(2);
    expect(codeOf(() => outbox.ack(stale!.eventId, stale!.fencingToken))).toBe("STALE_LEASE");
    expect(codeOf(() => outbox.nack(stale!.eventId, stale!.fencingToken, "x"))).toBe("STALE_LEASE");
    outbox.ack(fresh!.eventId, fresh!.fencingToken);
    expect(outbox.stats().delivered).toBe(1);
  });

  test("an expired lease nobody reclaimed can still be acked by its holder", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [{ stream: "s", type: "t" }]);
    const [lease] = outbox.claim("w", { limit: 1, leaseMs: 10 });
    time.advance(500);
    outbox.ack(lease!.eventId, lease!.fencingToken);
    expect(outbox.stats()).toEqual({ pending: 0, leased: 0, delivered: 1, dead: 0 });
  });

  test("acking twice is rejected the second time", () => {
    const { ledger, outbox } = setup();
    seed(ledger, [{ stream: "s", type: "t" }]);
    const [lease] = outbox.claim("w", { limit: 1, leaseMs: 10 });
    outbox.ack(lease!.eventId, lease!.fencingToken);
    expect(codeOf(() => outbox.ack(lease!.eventId, lease!.fencingToken))).toBe("STALE_LEASE");
    expect(codeOf(() => outbox.ack(424242, 1))).toBe("UNKNOWN_EVENT");
  });
});

describe("retries, crash replay and dead letters", () => {
  test("nack backs off exponentially and caps the delay", () => {
    const { ledger, outbox, time } = setup(":memory:", { maxAttempts: 10 });
    seed(ledger, [{ stream: "s", type: "t" }]);
    const delays: number[] = [];
    let lease = outbox.claim("w", { limit: 1, leaseMs: 10 })[0];
    for (let attempt = 1; attempt <= 6; attempt++) {
      expect(lease?.attempt).toBe(attempt);
      expect(outbox.nack(lease!.eventId, lease!.fencingToken, "boom")).toBe("retry");
      let waited = 0;
      let next = outbox.claim("w", { limit: 1, leaseMs: 10 })[0];
      while (next === undefined) {
        time.advance(1);
        waited += 1;
        next = outbox.claim("w", { limit: 1, leaseMs: 10 })[0];
      }
      delays.push(waited);
      lease = next;
    }
    expect(delays).toEqual([100, 200, 400, 800, 1_000, 1_000]);
  });

  test("a stream waits behind its backing-off head instead of skipping it", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [
      { stream: "s", type: "first" },
      { stream: "s", type: "second" },
    ]);
    const [head] = outbox.claim("w", { limit: 5, leaseMs: 10 });
    outbox.nack(head!.eventId, head!.fencingToken, "later");
    expect(outbox.claim("w", { limit: 5, leaseMs: 10 })).toEqual([]);
    time.advance(100);
    expect(outbox.claim("w", { limit: 5, leaseMs: 10 }).map((l) => l.type)).toEqual(["first"]);
  });

  test("after a crash, expired leases are redelivered in original order", () => {
    const { ledger, outbox, time } = setup();
    seed(ledger, [
      { stream: "a", type: "a1" },
      { stream: "b", type: "b1" },
      { stream: "a", type: "a2" },
    ]);
    outbox.claim("crashed", { limit: 5, leaseMs: 1_000 });
    time.advance(1_000);
    const replay = outbox.claim("rescuer", { limit: 5, leaseMs: 1_000 });
    expect(replay.map((l) => l.type)).toEqual(["a1", "b1"]);
    for (const lease of replay) outbox.ack(lease.eventId, lease.fencingToken);
    expect(outbox.claim("rescuer", { limit: 5, leaseMs: 1_000 }).map((l) => l.type)).toEqual([
      "a2",
    ]);
  });

  test("the final failed attempt dead-letters the event and unblocks its stream", () => {
    const { ledger, outbox, time } = setup(":memory:", { maxAttempts: 2 });
    seed(ledger, [
      { stream: "s", type: "poison" },
      { stream: "s", type: "next" },
    ]);
    const [one] = outbox.claim("w", { limit: 1, leaseMs: 10 });
    expect(outbox.nack(one!.eventId, one!.fencingToken, "e1")).toBe("retry");
    time.advance(100);
    const [two] = outbox.claim("w", { limit: 1, leaseMs: 10 });
    expect(outbox.nack(two!.eventId, two!.fencingToken, "e2")).toBe("dead");
    expect(outbox.deadLetters()).toEqual([
      {
        eventId: one!.eventId,
        stream: "s",
        type: "poison",
        payload: { i: 0 },
        attempts: 2,
        lastError: "e2",
      },
    ]);
    expect(outbox.claim("w", { limit: 5, leaseMs: 10 }).map((l) => l.type)).toEqual(["next"]);
  });

  test("an event whose last lease expired is dead-lettered, not handed out again", () => {
    const { ledger, outbox, time } = setup(":memory:", { maxAttempts: 2 });
    seed(ledger, [{ stream: "s", type: "crashy" }]);
    outbox.claim("w1", { limit: 1, leaseMs: 10 });
    time.advance(10);
    outbox.claim("w2", { limit: 1, leaseMs: 10 });
    time.advance(10);
    expect(outbox.claim("w3", { limit: 1, leaseMs: 10 })).toEqual([]);
    const [dead] = outbox.deadLetters();
    expect(dead?.lastError).toBe("lease expired");
    expect(dead?.attempts).toBe(2);
    expect(outbox.stats().dead).toBe(1);
  });

  test("replayed posts never enqueue duplicate events", () => {
    const { ledger, outbox } = setup();
    const input = {
      idempotencyKey: "dup",
      entries: [
        { account: "a", amount: -5 },
        { account: "b", amount: 5 },
      ],
      events: [{ stream: "s", type: "t", payload: { x: 1 } }],
    };
    ledger.post(input);
    ledger.post(input);
    ledger.post(input);
    expect(outbox.stats().pending).toBe(1);
  });
});

describe("concurrent workers", () => {
  test("four worker threads on one file deliver every event exactly once, in stream order", async () => {
    const path = tempDb();
    const { ledger } = setup(path);
    for (let batch = 0; batch < 40; batch++) {
      seed(
        ledger,
        Array.from({ length: 5 }, (_, i) => ({ stream: `stream-${(batch + i) % 7}`, type: "t" })),
      );
    }
    const workers = Array.from(
      { length: 4 },
      () => new Worker(new URL("./claimWorker.ts", import.meta.url).href),
    );
    const results = await Promise.all(
      workers.map(
        (worker, i) =>
          new Promise<Array<{ eventId: number; stream: string; token: number }>>(
            (resolve, reject) => {
              worker.onmessage = (message) =>
                message.data.error
                  ? reject(new Error(message.data.error))
                  : resolve(message.data.delivered);
              worker.onerror = (event) => reject(new Error(event.message));
              worker.postMessage({ path, workerId: `w${i}` });
            },
          ),
      ),
    );
    for (const worker of workers) worker.terminate();
    const all = results.flat();
    expect(all).toHaveLength(200);
    expect(new Set(all.map((d) => d.eventId)).size).toBe(200);
    expect(new Set(all.map((d) => d.token)).size).toBe(200);
    const byToken = all.toSorted((x, y) => x.token - y.token);
    const lastPerStream = new Map<string, number>();
    for (const delivery of byToken) {
      expect(delivery.eventId).toBeGreaterThan(lastPerStream.get(delivery.stream) ?? 0);
      lastPerStream.set(delivery.stream, delivery.eventId);
    }
  }, 30_000);
});
