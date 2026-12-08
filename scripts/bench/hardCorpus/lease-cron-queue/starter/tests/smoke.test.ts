import { expect, test } from "bun:test";
import { JobQueue, nextRun, openQueueDb } from "../src/index.ts";

test("computes the next quarter hour", () => {
  expect(nextRun("*/15 * * * *", new Date(2026, 0, 1, 10, 7))?.getMinutes()).toBe(15);
});

test("enqueues, leases and completes a job", () => {
  const queue = new JobQueue(openQueueDb(":memory:"));
  const { id } = queue.enqueue({ type: "email", payload: { to: "a@example.com" } });
  const lease = queue.acquire("worker-1", { leaseMs: 30_000 });
  expect(lease?.jobId).toBe(id);
  queue.complete(id, lease!.fencingToken);
  expect(queue.get(id)?.status).toBe("done");
});
