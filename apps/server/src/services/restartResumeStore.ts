import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";

/** Records every local thread whose turn a restart is about to cut off, so it can pick up again. */
export const oweRestartResumes = (db: Database): void => {
  db.run(
    `INSERT OR IGNORE INTO owed_restart_resumes (thread_id)
     SELECT DISTINCT t.thread_id FROM turns t
     JOIN threads th ON th.id = t.thread_id
     WHERE t.status = 'running' AND th.environment_id IS NULL`,
  );
};

/** Returns the owed resumes and clears them, so a resume that a restart interrupts is owed afresh. */
export const takeOwedRestartResumes = (db: Database): ReadonlyArray<ThreadId> =>
  db.transaction(() => {
    const rows = db
      .query<{ readonly thread_id: string }, []>("SELECT thread_id FROM owed_restart_resumes")
      .all();
    db.run("DELETE FROM owed_restart_resumes");
    return rows.map((row) => ThreadId.make(row.thread_id));
  })();
