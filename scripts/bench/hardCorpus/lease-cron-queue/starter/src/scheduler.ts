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

/** Turns cron entries into jobs. */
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
      const template = JSON.parse(entry.template) as JobTemplate;
      for (
        let t = nextRun(schedule, new Date(entry.anchor));
        t && t.getTime() <= now;
        t = nextRun(schedule, t)
      ) {
        const at = t.getTime();
        enqueued.push(this.#queue.enqueue({ ...template, runAt: at }).id);
        immediate(this.#db, () =>
          this.#db.query("UPDATE cron_entries SET anchor = ? WHERE name = ?").run(at, entry.name),
        );
      }
    }
    return enqueued;
  }
}
