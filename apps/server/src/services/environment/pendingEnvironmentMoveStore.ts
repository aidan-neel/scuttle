import type { Database } from "bun:sqlite";
import type { PendingEnvironmentMove } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";

/** Saves the thread's waiting move under a fresh request id, or clears it. Returns that id. */
export const writePendingMove = (
  db: Database,
  threadId: ThreadId,
  pending: PendingEnvironmentMove | null,
): string | null => {
  const requestId = pending === null ? null : crypto.randomUUID();
  db.prepare(
    `UPDATE threads
     SET pending_environment_at = ?, pending_environment_id = ?, pending_environment_name = ?,
         pending_environment_request_id = ?
     WHERE id = ?`,
  ).run(
    pending?.queuedAt ?? null,
    pending?.to?.id ?? null,
    pending?.to?.name ?? null,
    requestId,
    threadId,
  );
  return requestId;
};

/** Clears the waiting move only while it is still the one picked under `requestId`. */
export const clearPendingMoveIfCurrent = (
  db: Database,
  threadId: ThreadId,
  requestId: string | null,
): boolean =>
  db
    .prepare(
      `UPDATE threads
       SET pending_environment_at = NULL, pending_environment_id = NULL,
           pending_environment_name = NULL, pending_environment_request_id = NULL
       WHERE id = ? AND pending_environment_request_id IS ?`,
    )
    .run(threadId, requestId).changes > 0;

export const readPendingMoveRequestId = (db: Database, threadId: ThreadId): string | null =>
  db
    .query<{ readonly id: string | null }, [string]>(
      "SELECT pending_environment_request_id AS id FROM threads WHERE id = ?",
    )
    .get(threadId)?.id ?? null;
