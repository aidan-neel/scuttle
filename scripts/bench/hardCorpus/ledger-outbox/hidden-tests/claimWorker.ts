import { Outbox, openStore } from "../src/index.ts";

declare const self: Worker;

self.onmessage = (message: MessageEvent<{ path: string; workerId: string }>) => {
  try {
    self.postMessage({ delivered: drain(message.data.path, message.data.workerId) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};

const drain = (path: string, workerId: string) => {
  const outbox = new Outbox(openStore(path));
  const delivered: Array<{ eventId: number; stream: string; token: number }> = [];
  let idle = 0;
  while (idle < 20) {
    const leases = outbox.claim(workerId, { limit: 3, leaseMs: 60_000 });
    if (leases.length === 0) {
      idle += 1;
      Bun.sleepSync(1);
      continue;
    }
    idle = 0;
    for (const lease of leases) {
      outbox.ack(lease.eventId, lease.fencingToken);
      delivered.push({ eventId: lease.eventId, stream: lease.stream, token: lease.fencingToken });
    }
  }
  return delivered;
};
