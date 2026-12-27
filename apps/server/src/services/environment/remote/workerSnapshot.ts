import type { Database } from "bun:sqlite";
import { isActiveDelegationStatus, type RemoteWorkerSnapshot } from "@scuttle/contracts";
import { describeWorkerActivity } from "../../../mcp/taskProgress.ts";
import {
  listQuestionsByDelegationId,
  readDelegationByDelegationId,
} from "../../agent/agentWorkStore.ts";
import { readRecentTurnsForThread, readThreadById } from "../../threadStore.ts";
import { type ApprovalRow, rowToApproval } from "../../turnQueries.ts";
import { readRemoteMirror } from "./remoteMirror.ts";

const pendingApprovals = (db: Database, threadId: string) =>
  db
    .query<ApprovalRow, [string]>(
      "SELECT * FROM approvals WHERE thread_id = ? AND status = 'pending' ORDER BY created_at",
    )
    .all(threadId)
    .map(rowToApproval);

/** A worker as its lead on another machine sees it, or null once it is deleted. */
export const readWorkerSnapshot = (db: Database, id: string): RemoteWorkerSnapshot | null => {
  const delegation = readDelegationByDelegationId(db, id);
  if (!delegation) return null;

  const thread = readThreadById(db, delegation.childThreadId);
  if (!thread) return null;

  const mirror = delegation.remote ? readRemoteMirror(db, id) : null;
  const turn =
    isActiveDelegationStatus(delegation.status) && !mirror
      ? readRecentTurnsForThread(db, thread, 1, true).turns.at(-1)
      : undefined;

  return {
    delegation,
    thread,
    questions: listQuestionsByDelegationId(db, id),
    approvals: mirror ? mirror.approvals : pendingApprovals(db, thread.id),
    ...(turn ? { doing: describeWorkerActivity(turn.activities) } : {}),
  };
};
