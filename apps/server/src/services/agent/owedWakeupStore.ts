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
