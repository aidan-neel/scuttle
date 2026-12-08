import type { Database } from "bun:sqlite";
import { immediate } from "./db.ts";

export class QueueError extends Error {
  readonly code: "LEASE_LOST" | "UNKNOWN_JOB" | "VALIDATION";

  constructor(code: QueueError["code"], message: string) {
    super(message);
    this.name = "QueueError";
    this.code = code;
  }
}

export interface QueueOptions {
  readonly now?: () => number;
  readonly random?: () => number;
  readonly agingMs?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
}

export interface EnqueueInput {
  readonly type: string;
  readonly payload?: unknown;
  readonly runAt?: number;
  readonly priority?: number;
  readonly maxAttempts?: number;
  readonly dedupeKey?: string;
}

export interface Lease {
  readonly jobId: number;
  readonly type: string;
  readonly payload: unknown;
  readonly attempt: number;
  readonly fencingToken: number;
  readonly leaseExpiresAt: number;
}

export type JobStatus = "queued" | "leased" | "done" | "failed";

export interface JobView {
  readonly id: number;
  readonly type: string;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly priority: number;
  readonly runAt: number;
  readonly lastError: string | null;
}

interface JobRow {
  readonly id: number;
  readonly type: string;
  readonly payload: string;
  readonly priority: number;
  readonly run_at: number;
  readonly attempts: number;
  readonly max_attempts: number;
  readonly status: JobStatus;
  readonly lease_token: number | null;
  readonly lease_expires_at: number | null;
  readonly last_error: string | null;
}

const CANDIDATES = `
SELECT * FROM jobs
WHERE (status = 'queued' AND run_at <= ?1) OR (status = 'leased' AND lease_expires_at <= ?1)
ORDER BY priority + CAST((?1 - run_at) / ?2 AS INTEGER) DESC, run_at ASC, id ASC`;

export class JobQueue {
  readonly #db: Database;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #agingMs: number;
  readonly #baseDelayMs: number;
  readonly #maxDelayMs: number;

  constructor(db: Database, options: QueueOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? Math.random;
    this.#agingMs = options.agingMs ?? 60_000;
    this.#baseDelayMs = options.baseDelayMs ?? 1_000;
    this.#maxDelayMs = options.maxDelayMs ?? 300_000;
  }

  now(): number {
    return this.#now();
  }

  enqueue(input: EnqueueInput): { readonly id: number; readonly deduped: boolean } {
    const maxAttempts = input.maxAttempts ?? 3;
    if (!input.type) throw new QueueError("VALIDATION", "type is required");
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1)
      throw new QueueError("VALIDATION", "maxAttempts must be a positive integer");
    return immediate(this.#db, () => {
      if (input.dedupeKey !== undefined) {
        const existing = this.#db
          .query<{ id: number }, [string]>("SELECT id FROM jobs WHERE dedupe_key = ?")
          .get(input.dedupeKey);
        if (existing) return { id: existing.id, deduped: true };
      }
      const now = this.#now();
      const row = this.#db
        .query<{ id: number }, [string, string, number, number, number, string | null, number]>(
          `INSERT INTO jobs (type, payload, priority, run_at, max_attempts, dedupe_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .get(
          input.type,
          JSON.stringify(input.payload ?? null),
          input.priority ?? 0,
          input.runAt ?? now,
          maxAttempts,
          input.dedupeKey ?? null,
          now,
        )!;
      return { id: row.id, deduped: false };
    });
  }

  /**
   * Leases the most urgent ready job. Urgency is priority plus one point per `agingMs` waited, so
   * old low-priority work cannot starve. An expired lease on a final attempt fails the job.
   */
  acquire(workerId: string, options: { readonly leaseMs: number }): Lease | null {
    if (!Number.isInteger(options.leaseMs) || options.leaseMs < 1)
      throw new QueueError("VALIDATION", "leaseMs must be a positive integer");
    return immediate(this.#db, () => {
      const now = this.#now();
      this.#db
        .query(
          `UPDATE jobs SET status = 'failed', last_error = 'lease expired', lease_owner = NULL,
             lease_expires_at = NULL
           WHERE status = 'leased' AND lease_expires_at <= ? AND attempts >= max_attempts`,
        )
        .run(now);
      const row = this.#db.query<JobRow, [number, number]>(CANDIDATES).get(now, this.#agingMs);
      if (!row) return null;
      const token = this.#db
        .query<{ value: number }, []>(
          "UPDATE counters SET value = value + 1 WHERE name = 'fencing_token' RETURNING value",
        )
        .get()!.value;
      const leaseExpiresAt = now + options.leaseMs;
      this.#db
        .query(
          `UPDATE jobs SET status = 'leased', attempts = attempts + 1, lease_owner = ?,
             lease_token = ?, lease_expires_at = ? WHERE id = ?`,
        )
        .run(workerId, token, leaseExpiresAt, row.id);
      return {
        jobId: row.id,
        type: row.type,
        payload: JSON.parse(row.payload),
        attempt: row.attempts + 1,
        fencingToken: token,
        leaseExpiresAt,
      };
    });
  }

  #owned(jobId: number, token: number): JobRow {
    const row = this.#db.query<JobRow, [number]>("SELECT * FROM jobs WHERE id = ?").get(jobId);
    if (!row) throw new QueueError("UNKNOWN_JOB", `job ${jobId} does not exist`);
    if (row.status !== "leased" || row.lease_token !== token)
      throw new QueueError("LEASE_LOST", `token ${token} no longer holds job ${jobId}`);
    return row;
  }

  /** Extends a live lease. An expired lease cannot be renewed, even if nobody took it yet. */
  renew(jobId: number, token: number, leaseMs: number): number {
    return immediate(this.#db, () => {
      const row = this.#owned(jobId, token);
      const now = this.#now();
      if ((row.lease_expires_at ?? 0) <= now)
        throw new QueueError("LEASE_LOST", `lease on job ${jobId} expired`);
      const expires = now + leaseMs;
      this.#db.query("UPDATE jobs SET lease_expires_at = ? WHERE id = ?").run(expires, jobId);
      return expires;
    });
  }

  complete(jobId: number, token: number): void {
    immediate(this.#db, () => {
      this.#owned(jobId, token);
      this.#db
        .query(
          "UPDATE jobs SET status = 'done', lease_owner = NULL, lease_expires_at = NULL WHERE id = ?",
        )
        .run(jobId);
    });
  }

  /** Records a failed attempt: retried after capped exponential backoff with equal jitter. */
  fail(jobId: number, token: number, error: string): "retry" | "failed" {
    return immediate(this.#db, () => {
      const row = this.#owned(jobId, token);
      if (row.attempts >= row.max_attempts) {
        this.#db
          .query(
            `UPDATE jobs SET status = 'failed', last_error = ?, lease_owner = NULL,
               lease_expires_at = NULL WHERE id = ?`,
          )
          .run(error, jobId);
        return "failed";
      }
      const cap = Math.min(this.#maxDelayMs, this.#baseDelayMs * 2 ** (row.attempts - 1));
      const delay = Math.floor(cap / 2 + this.#random() * (cap / 2));
      this.#db
        .query(
          `UPDATE jobs SET status = 'queued', last_error = ?, run_at = ?, lease_owner = NULL,
             lease_expires_at = NULL WHERE id = ?`,
        )
        .run(error, this.#now() + delay, jobId);
      return "retry";
    });
  }

  /** Gives a job back untouched: it is ready again at once and the attempt does not count. */
  release(jobId: number, token: number): void {
    immediate(this.#db, () => {
      this.#owned(jobId, token);
      this.#db
        .query(
          `UPDATE jobs SET status = 'queued', attempts = attempts - 1, run_at = ?,
             lease_owner = NULL, lease_expires_at = NULL WHERE id = ?`,
        )
        .run(this.#now(), jobId);
    });
  }

  get(jobId: number): JobView | null {
    const row = this.#db.query<JobRow, [number]>("SELECT * FROM jobs WHERE id = ?").get(jobId);
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      attempts: row.attempts,
      priority: row.priority,
      runAt: row.run_at,
      lastError: row.last_error,
    };
  }

  counts(): Record<JobStatus, number> {
    const rows = this.#db
      .query<{ status: JobStatus; n: number }, []>(
        "SELECT status, COUNT(*) AS n FROM jobs GROUP BY status",
      )
      .all();
    const out: Record<JobStatus, number> = { queued: 0, leased: 0, done: 0, failed: 0 };
    for (const row of rows) out[row.status] = row.n;
    return out;
  }
}
