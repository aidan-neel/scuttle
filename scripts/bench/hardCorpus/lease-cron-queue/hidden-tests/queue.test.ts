import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobQueue, openQueueDb, QueueError } from "../src/index.ts";

const setup = (options: { random?: () => number; path?: string } = {}) => {
  let now = 1_000_000;
  const queue = new JobQueue(openQueueDb(options.path ?? ":memory:"), {
    now: () => now,
    random: options.random ?? (() => 0),
    agingMs: 10_000,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
  });
  return { queue, advance: (ms: number) => (now += ms), now: () => now };
};

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof QueueError) return error.code;
    throw error;
  }
  return "no error";
};

describe("leases and fencing", () => {
  test("a delayed job is invisible until its run time", () => {
    const { queue, advance, now } = setup();
    queue.enqueue({ type: "email", payload: { to: "a" }, runAt: now() + 5_000 });
    expect(queue.acquire("w", { leaseMs: 1_000 })).toBeNull();
    advance(5_000);
    const lease = queue.acquire("w", { leaseMs: 1_000 });
    expect(lease?.payload).toEqual({ to: "a" });
    expect(lease?.attempt).toBe(1);
  });

  test("a worker that lost its lease cannot complete, fail or renew", () => {
    const { queue, advance } = setup();
    const { id } = queue.enqueue({ type: "t" });
    const stale = queue.acquire("slow", { leaseMs: 1_000 })!;
    advance(1_000);
    const fresh = queue.acquire("fast", { leaseMs: 1_000 })!;
    expect(fresh.jobId).toBe(id);
    expect(fresh.fencingToken).toBeGreaterThan(stale.fencingToken);
    expect(codeOf(() => queue.complete(id, stale.fencingToken))).toBe("LEASE_LOST");
    expect(codeOf(() => queue.fail(id, stale.fencingToken, "x"))).toBe("LEASE_LOST");
    expect(codeOf(() => queue.renew(id, stale.fencingToken, 1_000))).toBe("LEASE_LOST");
    queue.complete(id, fresh.fencingToken);
    expect(queue.get(id)?.status).toBe("done");
  });

  test("renew extends a live lease but never revives an expired one", () => {
    const { queue, advance } = setup();
    const { id } = queue.enqueue({ type: "t" });
    const lease = queue.acquire("w", { leaseMs: 1_000 })!;
    advance(900);
    expect(queue.renew(id, lease.fencingToken, 1_000)).toBe(1_000_000 + 900 + 1_000);
    advance(999);
    expect(queue.acquire("other", { leaseMs: 1_000 })).toBeNull();
    advance(1);
    expect(codeOf(() => queue.renew(id, lease.fencingToken, 1_000))).toBe("LEASE_LOST");
  });

  test("completing after expiry is allowed while nobody else holds the job", () => {
    const { queue, advance } = setup();
    const { id } = queue.enqueue({ type: "t" });
    const lease = queue.acquire("w", { leaseMs: 10 })!;
    advance(50);
    queue.complete(id, lease.fencingToken);
    expect(queue.counts()).toEqual({ queued: 0, leased: 0, done: 1, failed: 0 });
  });

  test("fencing tokens are unique across connections to one file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "queue-")), "q.db");
    const a = setup({ path });
    const b = new JobQueue(openQueueDb(path), { now: a.now });
    a.queue.enqueue({ type: "x" });
    a.queue.enqueue({ type: "y" });
    const one = a.queue.acquire("w1", { leaseMs: 60_000 })!;
    const two = b.acquire("w2", { leaseMs: 60_000 })!;
    expect(one.jobId).not.toBe(two.jobId);
    expect(two.fencingToken).toBeGreaterThan(one.fencingToken);
  });

  test("four threads acquire 150 jobs with no job leased twice", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "queue-")), "q.db");
    const { queue } = setup({ path });
    for (let i = 0; i < 150; i++) queue.enqueue({ type: "t", payload: i, priority: i % 3 });
    const workers = Array.from(
      { length: 4 },
      () => new Worker(new URL("./acquireWorker.ts", import.meta.url).href),
    );
    const results = await Promise.all(
      workers.map(
        (worker, i) =>
          new Promise<Array<{ jobId: number; token: number }>>((resolve, reject) => {
            worker.onmessage = (m) =>
              m.data.error ? reject(new Error(m.data.error)) : resolve(m.data.done);
            worker.onerror = (e) => reject(new Error(e.message));
            worker.postMessage({ path, workerId: `w${i}` });
          }),
      ),
    );
    for (const worker of workers) worker.terminate();
    const all = results.flat();
    expect(all).toHaveLength(150);
    expect(new Set(all.map((d) => d.jobId)).size).toBe(150);
    expect(new Set(all.map((d) => d.token)).size).toBe(150);
  }, 30_000);
});

describe("retries", () => {
  test("backoff doubles from the base, is capped, and uses equal jitter", () => {
    const low = setup({ random: () => 0 });
    const high = setup({ random: () => 0.999_999 });
    const delays = (q: ReturnType<typeof setup>) => {
      const { id } = q.queue.enqueue({ type: "t", maxAttempts: 10 });
      const out: number[] = [];
      for (let i = 0; i < 6; i++) {
        const lease = q.queue.acquire("w", { leaseMs: 10 })!;
        expect(q.queue.fail(id, lease.fencingToken, "boom")).toBe("retry");
        out.push(q.queue.get(id)!.runAt - q.now());
        q.advance(out.at(-1)!);
      }
      return out;
    };
    expect(delays(low)).toEqual([500, 1_000, 2_000, 4_000, 4_000, 4_000]);
    expect(delays(high)).toEqual([999, 1_999, 3_999, 7_999, 7_999, 7_999]);
  });

  test("the final failed attempt marks the job failed with its error", () => {
    const { queue, advance } = setup();
    const { id } = queue.enqueue({ type: "t", maxAttempts: 2 });
    const first = queue.acquire("w", { leaseMs: 10 })!;
    queue.fail(id, first.fencingToken, "e1");
    advance(10_000);
    const second = queue.acquire("w", { leaseMs: 10 })!;
    expect(second.attempt).toBe(2);
    expect(queue.fail(id, second.fencingToken, "e2")).toBe("failed");
    expect(queue.get(id)).toMatchObject({ status: "failed", attempts: 2, lastError: "e2" });
  });

  test("a lease that expires on the final attempt fails the job instead of re-running it", () => {
    const { queue, advance } = setup();
    const { id } = queue.enqueue({ type: "t", maxAttempts: 1 });
    queue.acquire("crashes", { leaseMs: 10 });
    advance(10);
    expect(queue.acquire("w", { leaseMs: 10 })).toBeNull();
    expect(queue.get(id)).toMatchObject({ status: "failed", lastError: "lease expired" });
  });

  test("release makes a job ready at once without spending an attempt", () => {
    const { queue } = setup();
    const { id } = queue.enqueue({ type: "t", maxAttempts: 1 });
    const lease = queue.acquire("w", { leaseMs: 10_000 })!;
    queue.release(id, lease.fencingToken);
    expect(queue.get(id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(queue.acquire("w", { leaseMs: 10 })?.attempt).toBe(1);
  });
});

describe("ordering", () => {
  test("higher priority first, then earlier run time, then insertion order", () => {
    const { queue, now } = setup();
    queue.enqueue({ type: "late-low", priority: 0, runAt: now() });
    queue.enqueue({ type: "b", priority: 1, runAt: now() - 1 });
    queue.enqueue({ type: "a", priority: 1, runAt: now() - 1 });
    queue.enqueue({ type: "top", priority: 2, runAt: now() });
    const order = [1, 2, 3, 4].map(() => queue.acquire("w", { leaseMs: 60_000 })!.type);
    expect(order).toEqual(["top", "b", "a", "late-low"]);
  });

  test("aging lets a long-waiting low-priority job beat fresh high-priority work", () => {
    const { queue, advance, now } = setup();
    queue.enqueue({ type: "old-low", priority: 0, runAt: now() });
    advance(50_000);
    for (let i = 0; i < 3; i++) queue.enqueue({ type: "fresh-high", priority: 4, runAt: now() });
    expect(queue.acquire("w", { leaseMs: 60_000 })?.type).toBe("old-low");
  });

  test("aging counts whole periods only", () => {
    const { queue, advance, now } = setup();
    queue.enqueue({ type: "old", priority: 0, runAt: now() });
    advance(19_999);
    queue.enqueue({ type: "new", priority: 2, runAt: now() });
    expect(queue.acquire("w", { leaseMs: 60_000 })?.type).toBe("new");
  });

  test("a dedupe key returns the existing job", () => {
    const { queue } = setup();
    const first = queue.enqueue({ type: "t", dedupeKey: "k" });
    const second = queue.enqueue({ type: "t", dedupeKey: "k", payload: "other" });
    expect(second).toEqual({ id: first.id, deduped: true });
    expect(queue.counts().queued).toBe(1);
  });
});
