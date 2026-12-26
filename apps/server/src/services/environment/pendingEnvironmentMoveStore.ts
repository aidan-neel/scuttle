import type { Database } from "bun:sqlite";
import type { PendingEnvironmentMove } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";

export const writePendingMove = (
  db: Database,
  threadId: ThreadId,
  pending: PendingEnvironmentMove | null,
): string | null => {
  const requestId = pending === null ? null : crypto.randomUUID();
  db.prepare(
    `UPDATE threads
     SET pending_environment_at = ?, pending_environment_id = ?, pending_environment_name = ?,
         pending_environment_request_id = ?, pending_environment_cwd = ?,
         pending_environment_project_id = ?, pending_environment_failure = NULL
     WHERE id = ?`,
  ).run(
    pending?.queuedAt ?? null,
    pending?.to?.id ?? null,
    pending?.to?.name ?? null,
    requestId,
    pending?.targetCwd ?? null,
    pending?.targetProjectId ?? null,
    threadId,
  );
  return requestId;
};

export const failPendingMoveIfCurrent = (
  db: Database,
  threadId: ThreadId,
  requestId: string | null,
  failure: string,
): boolean =>
  db
    .prepare(
      `UPDATE threads SET pending_environment_failure = ?
       WHERE id = ? AND pending_environment_request_id IS ?`,
    )
    .run(failure, threadId, requestId).changes > 0;

export const readPendingMoveRequestId = (db: Database, threadId: ThreadId): string | null =>
  db
    .query<{ readonly id: string | null }, [string]>(
      "SELECT pending_environment_request_id AS id FROM threads WHERE id = ?",
    )
    .get(threadId)?.id ?? null;

/** Every thread with a waiting move, and whether its last turn failed, which holds its queue. */
export const listPendingMoveThreads = (
  db: Database,
): ReadonlyArray<{ readonly threadId: ThreadId; readonly lastTurnFailed: boolean }> =>
  db
    .query<{ readonly id: string; readonly last_status: string | null }, []>(
      `SELECT t.id,
              (SELECT status FROM turns WHERE thread_id = t.id ORDER BY seq DESC LIMIT 1) AS last_status
       FROM threads t
       WHERE t.pending_environment_at IS NOT NULL AND t.pending_environment_failure IS NULL`,
    )
    .all()
    .map((row) => ({
      threadId: ThreadId.make(row.id),
      lastTurnFailed: row.last_status === "failed",
    }));
