import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CronScheduler, JobQueue, openQueueDb, Worker } from "../src/index.ts";

const T0 = Date.UTC(2026, 11, 7, 10, 0, 0);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fakeClock = () => {
  let now = T0;
  return { now: () => now, set: (iso: string) => (now = Date.parse(iso)) };
};

describe("cron scheduler", () => {
  test("enqueues each due occurrence exactly once", () => {
    const clock = fakeClock();
    const db = openQueueDb(":memory:");
    const queue = new JobQueue(db, { now: clock.now });
    const scheduler = new CronScheduler(db, queue);
    scheduler.register("report", "*/5 * * * *", { type: "report", payload: { kind: "hourly" } });
    expect(scheduler.tick()).toEqual([]);
    clock.set("2026-12-07T10:05:00Z");
    const [id] = scheduler.tick();
    expect(id).toBeDefined();
    expect(scheduler.tick()).toEqual([]);
    expect(queue.get(id!)).toMatchObject({
      type: "report",
      runAt: Date.parse("2026-12-07T10:05:00Z"),
    });
  });

  test("after downtime only the latest missed occurrence is enqueued", () => {
    const clock = fakeClock();
    const db = openQueueDb(":memory:");
    const queue = new JobQueue(db, { now: clock.now });
    const scheduler = new CronScheduler(db, queue);
    scheduler.register("sync", "0 * * * *", { type: "sync" });
    clock.set("2026-12-07T15:30:00Z");
    const ids = scheduler.tick();
    expect(ids).toHaveLength(1);
    expect(queue.get(ids[0]!)?.runAt).toBe(Date.parse("2026-12-07T15:00:00Z"));
    clock.set("2026-12-07T16:00:00Z");
    expect(scheduler.tick()).toHaveLength(1);
  });

  test("two schedulers sharing a database never double-enqueue an occurrence", () => {
    const clock = fakeClock();
    const path = join(mkdtempSync(join(tmpdir(), "cron-")), "q.db");
    const dbA = openQueueDb(path);
    const queueA = new JobQueue(dbA, { now: clock.now });
    const a = new CronScheduler(dbA, queueA);
    a.register("nightly", "0 0 * * *", { type: "backup" });
    const dbB = openQueueDb(path);
    const b = new CronScheduler(dbB, new JobQueue(dbB, { now: clock.now }));
    clock.set("2026-12-08T00:00:30Z");
    const fromA = a.tick();
    const fromB = b.tick();
    expect(fromA.length + fromB.length).toBe(1);
    expect(queueA.counts().queued).toBe(1);
  });

  test("rejects an invalid expression at registration", () => {
    const db = openQueueDb(":memory:");
    const scheduler = new CronScheduler(db, new JobQueue(db));
    expect(() => scheduler.register("bad", "61 * * * *", { type: "x" })).toThrow();
  });
});

describe("worker", () => {
  const realQueue = () => {
    const db = openQueueDb(":memory:");
    return new JobQueue(db, { baseDelayMs: 10_000, random: () => 0 });
  };

  test("completes successful jobs and retries thrown ones", async () => {
    const queue = realQueue();
    const ok = queue.enqueue({ type: "ok" }).id;
    const bad = queue.enqueue({ type: "bad" }).id;
    const worker = new Worker(
      queue,
      async (payload, ctx) => {
        if (ctx.lease.type === "bad") throw new Error("handler exploded");
        return payload as undefined;
      },
      { workerId: "w", concurrency: 2, leaseMs: 5_000 },
    );
    expect(worker.runOnce()).toBe(2);
    await worker.drain({ timeoutMs: 1_000 });
    expect(queue.get(ok)?.status).toBe("done");
    expect(queue.get(bad)).toMatchObject({
      status: "queued",
      attempts: 1,
      lastError: "handler exploded",
    });
  });

  test("drain waits for running handlers and leaves unstarted jobs queued", async () => {
    const queue = realQueue();
    for (let i = 0; i < 5; i++) queue.enqueue({ type: "t", payload: i });
    const finished: unknown[] = [];
    const worker = new Worker(
      queue,
      async (payload) => {
        await sleep(60);
        finished.push(payload);
      },
      { workerId: "w", concurrency: 2, leaseMs: 5_000 },
    );
    worker.runOnce();
    const result = await worker.drain({ timeoutMs: 2_000 });
    expect(result).toEqual({ completed: 2, released: 0 });
    expect(finished).toHaveLength(2);
    expect(worker.runOnce()).toBe(0);
    expect(queue.counts()).toEqual({ queued: 3, leased: 0, done: 2, failed: 0 });
  });

  test("drain releases handlers that outlive the deadline and aborts them", async () => {
    const queue = realQueue();
    const { id } = queue.enqueue({ type: "slow", maxAttempts: 1 });
    let aborted = false;
    const worker = new Worker(
      queue,
      (_payload, ctx) =>
        new Promise<void>((resolve) => {
          ctx.signal.addEventListener("abort", () => {
            aborted = true;
            resolve();
          });
        }),
      { workerId: "w", leaseMs: 5_000 },
    );
    worker.runOnce();
    const result = await worker.drain({ timeoutMs: 50 });
    expect(result).toEqual({ completed: 0, released: 1 });
    expect(aborted).toBe(true);
    await sleep(20);
    expect(queue.get(id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(queue.acquire("next", { leaseMs: 1_000 })?.jobId).toBe(id);
  });

  test("heartbeats keep a long job's lease so nobody else runs it", async () => {
    const queue = realQueue();
    const { id } = queue.enqueue({ type: "long" });
    let runs = 0;
    const worker = new Worker(
      queue,
      async () => {
        runs += 1;
        await sleep(450);
      },
      { workerId: "w", leaseMs: 150 },
    );
    worker.runOnce();
    for (let i = 0; i < 6; i++) {
      await sleep(60);
      expect(queue.acquire("thief", { leaseMs: 1_000 })).toBeNull();
    }
    await worker.drain({ timeoutMs: 2_000 });
    expect(runs).toBe(1);
    expect(queue.get(id)?.status).toBe("done");
  });

  test("a handler that lost its lease does not overwrite the new owner's result", async () => {
    let now = T0;
    const queue = new JobQueue(openQueueDb(":memory:"), { now: () => now });
    const { id } = queue.enqueue({ type: "t" });
    const worker = new Worker(
      queue,
      async (_p, ctx) => {
        await sleep(30);
        expect(ctx.signal.aborted).toBe(true);
      },
      { workerId: "w", leaseMs: 30 },
    );
    worker.runOnce();
    now += 1_000;
    const thief = queue.acquire("thief", { leaseMs: 60_000 })!;
    await worker.drain({ timeoutMs: 1_000 });
    expect(queue.get(id)?.status).toBe("leased");
    queue.complete(id, thief.fencingToken);
    expect(queue.get(id)?.status).toBe("done");
  });
});
