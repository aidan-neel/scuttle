import { JobQueue, openQueueDb } from "../src/index.ts";

declare const self: Worker;

self.onmessage = (message: MessageEvent<{ path: string; workerId: string }>) => {
  try {
    const queue = new JobQueue(openQueueDb(message.data.path));
    const done: Array<{ jobId: number; token: number }> = [];
    let idle = 0;
    while (idle < 20) {
      const lease = queue.acquire(message.data.workerId, { leaseMs: 60_000 });
      if (!lease) {
        idle += 1;
        Bun.sleepSync(1);
        continue;
      }
      idle = 0;
      queue.complete(lease.jobId, lease.fencingToken);
      done.push({ jobId: lease.jobId, token: lease.fencingToken });
    }
    self.postMessage({ done });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
