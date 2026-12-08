import type { Database } from "bun:sqlite";
import { nextRun, parseCron } from "./cron.ts";
import { immediate } from "./db.ts";
import type { JobQueue } from "./queue.ts";

export interface JobTemplate {
  readonly type: string;
  readonly payload?: unknown;
  readonly priority?: number;
  readonly maxAttempts?: number;
}

interface EntryRow {
  readonly name: string;
  readonly expression: string;
  readonly template: string;
  readonly anchor: number;
}

/**
 * Turns cron entries into jobs. Each tick enqueues at most one job per entry: the latest
 * occurrence in (anchor, now]. Missed earlier occurrences are skipped. Every occurrence has a
 * dedupe key, so schedulers on several connections never enqueue it twice.
 */
export class CronScheduler {
  readonly #db: Database;
  readonly #queue: JobQueue;

  constructor(db: Database, queue: JobQueue) {
    this.#db = db;
    this.#queue = queue;
  }

  register(name: string, expression: string, template: JobTemplate): void {
    parseCron(expression);
    const now = this.#queue.now();
    this.#db
      .query(
        `INSERT INTO cron_entries (name, expression, template, anchor) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET expression = excluded.expression, template = excluded.template`,
      )
      .run(name, expression, JSON.stringify(template), now);
  }

  unregister(name: string): void {
    this.#db.query("DELETE FROM cron_entries WHERE name = ?").run(name);
  }

  tick(): ReadonlyArray<number> {
    const now = this.#queue.now();
    const entries = this.#db.query<EntryRow, []>("SELECT * FROM cron_entries ORDER BY name").all();
    const enqueued: number[] = [];
    for (const entry of entries) {
      const schedule = parseCron(entry.expression);
      let latest: Date | null = null;
      for (
        let t = nextRun(schedule, new Date(entry.anchor));
        t && t.getTime() <= now;
        t = nextRun(schedule, t)
      ) {
        latest = t;
      }
      if (!latest) continue;
      const at = latest.getTime();
      const template = JSON.parse(entry.template) as JobTemplate;
      const job = this.#queue.enqueue({
        ...template,
        runAt: at,
        dedupeKey: `cron:${entry.name}:${at}`,
      });
      immediate(this.#db, () =>
        this.#db
          .query("UPDATE cron_entries SET anchor = MAX(anchor, ?) WHERE name = ?")
          .run(at, entry.name),
      );
      if (!job.deduped) enqueued.push(job.id);
    }
    return enqueued;
  }
}
