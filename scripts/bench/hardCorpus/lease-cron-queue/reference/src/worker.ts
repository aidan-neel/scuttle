import { type JobQueue, type Lease, QueueError } from "./queue.ts";

export interface JobContext {
  readonly signal: AbortSignal;
  readonly lease: Lease;
}

export type Handler = (payload: unknown, ctx: JobContext) => Promise<void> | void;

export interface WorkerOptions {
  readonly workerId: string;
  readonly concurrency?: number;
  readonly leaseMs?: number;
}

export interface DrainResult {
  readonly completed: number;
  readonly released: number;
}

interface Running {
  readonly lease: Lease;
  readonly controller: AbortController;
  readonly done: Promise<void>;
  readonly heartbeat: ReturnType<typeof setInterval>;
  settled: boolean;
}

/**
 * Runs handlers for leased jobs and keeps their leases alive with heartbeats. `drain` stops new
 * work, waits for running handlers, and releases any still running at the deadline so no job is
 * stranded in a lease nobody will finish.
 */
export class Worker {
  readonly #queue: JobQueue;
  readonly #handler: Handler;
  readonly #id: string;
  readonly #concurrency: number;
  readonly #leaseMs: number;
  readonly #running = new Set<Running>();
  #draining = false;
  #completed = 0;

  constructor(queue: JobQueue, handler: Handler, options: WorkerOptions) {
    this.#queue = queue;
    this.#handler = handler;
    this.#id = options.workerId;
    this.#concurrency = options.concurrency ?? 1;
    this.#leaseMs = options.leaseMs ?? 30_000;
  }

  get inFlight(): number {
    return this.#running.size;
  }

  /** Fills free slots with ready jobs. Returns how many handlers started. */
  runOnce(): number {
    let started = 0;
    while (!this.#draining && this.#running.size < this.#concurrency) {
      const lease = this.#queue.acquire(this.#id, { leaseMs: this.#leaseMs });
      if (!lease) break;
      this.#start(lease);
      started += 1;
    }
    return started;
  }

  #start(lease: Lease): void {
    const controller = new AbortController();
    const heartbeat = setInterval(
      () => {
        try {
          this.#queue.renew(lease.jobId, lease.fencingToken, this.#leaseMs);
        } catch {
          controller.abort(new QueueError("LEASE_LOST", `lost the lease on job ${lease.jobId}`));
        }
      },
      Math.max(1, Math.floor(this.#leaseMs / 3)),
    );
    const running: Running = {
      lease,
      controller,
      heartbeat,
      settled: false,
      done: Promise.resolve()
        .then(() => this.#handler(lease.payload, { signal: controller.signal, lease }))
        .then(
          () => this.#settle(running, () => this.#queue.complete(lease.jobId, lease.fencingToken)),
          (error: unknown) =>
            this.#settle(running, () =>
              this.#queue.fail(
                lease.jobId,
                lease.fencingToken,
                error instanceof Error ? error.message : String(error),
              ),
            ),
        ),
    };
    this.#running.add(running);
  }

  #settle(running: Running, record: () => unknown): void {
    clearInterval(running.heartbeat);
    this.#running.delete(running);
    if (running.settled) return;
    running.settled = true;
    try {
      record();
      this.#completed += 1;
    } catch (error) {
      if (!(error instanceof QueueError && error.code === "LEASE_LOST")) throw error;
    }
  }

  async drain(options: { readonly timeoutMs: number }): Promise<DrainResult> {
    this.#draining = true;
    const before = this.#completed;
    const all = Promise.all([...this.#running].map((r) => r.done));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      all,
      new Promise((resolve) => (timer = setTimeout(resolve, options.timeoutMs))),
    ]);
    clearTimeout(timer);
    let released = 0;
    for (const running of this.#running) {
      running.settled = true;
      clearInterval(running.heartbeat);
      this.#running.delete(running);
      running.controller.abort(new Error("worker is draining"));
      try {
        this.#queue.release(running.lease.jobId, running.lease.fencingToken);
        released += 1;
      } catch (error) {
        if (!(error instanceof QueueError && error.code === "LEASE_LOST")) throw error;
      }
    }
    return { completed: this.#completed - before, released };
  }
}
