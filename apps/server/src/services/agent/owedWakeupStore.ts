import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";

/** Records that a coordinator is owed a wakeup, so one that a restart interrupts is sent again. */
export const oweWakeup = (db: Database, threadId: ThreadId): void => {
  db.prepare(
    "INSERT OR IGNORE INTO owed_wakeups (thread_id) SELECT id FROM threads WHERE id = ?",
  ).run(threadId);
};

export const forgetOwedWakeup = (db: Database, threadId: ThreadId): void => {
  db.prepare("DELETE FROM owed_wakeups WHERE thread_id = ?").run(threadId);
};

export const listOwedWakeups = (db: Database): ReadonlyArray<ThreadId> =>
  db
    .query<{ readonly thread_id: string }, []>("SELECT thread_id FROM owed_wakeups")
    .all()
    .map((row) => ThreadId.make(row.thread_id));

/** Records that a partial wakeup told a coordinator to keep its final update for the last one. */
export const awaitFinalWakeup = (db: Database, threadId: ThreadId): void => {
  db.prepare(
    "INSERT OR IGNORE INTO awaited_final_wakeups (thread_id) SELECT id FROM threads WHERE id = ?",
  ).run(threadId);
};

export const forgetFinalWakeup = (db: Database, threadId: ThreadId): void => {
  db.prepare("DELETE FROM awaited_final_wakeups WHERE thread_id = ?").run(threadId);
};

export const awaitsFinalWakeup = (db: Database, threadId: ThreadId): boolean =>
  db.query("SELECT 1 FROM awaited_final_wakeups WHERE thread_id = ?").get(threadId) !== null;
