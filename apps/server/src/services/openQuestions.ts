import type { Database } from "bun:sqlite";
import type {
  PendingApproval,
  ThreadStatus,
  TurnStatus,
  UserInputAnswers,
} from "@scuttle/contracts";
import { ApprovalId, type ThreadId } from "@scuttle/shared/ids";
import { formatQuestionAnswers } from "@scuttle/shared/questionAnswers";
import type * as EventBus from "./EventBus.ts";
import { dismissPendingApprovalsForThread } from "./threadApprovals.ts";
import { enqueueTurn, moveQueuedTurnToFront } from "./threadQueueStore.ts";
import { type ApprovalRow, rowToApproval } from "./turnQueries.ts";

/** The status of a thread with no running turn. A question it still waits on wins. */
export const restingStatus = (db: Database, threadId: string): ThreadStatus => {
  const open = db
    .query<{ readonly id: string }, [string]>(
      `SELECT id FROM approvals WHERE thread_id = ? AND status = 'pending' AND follow_up_owed = 1
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(threadId);
  if (!open) return { kind: "idle" };
  return { kind: "needs-input", approvalId: ApprovalId.make(open.id), turnEnded: true };
};

export const settledThreadStatus = (
  db: Database,
  threadId: string,
  outcome: { readonly status: TurnStatus; readonly errorMessage?: string | undefined },
): ThreadStatus => {
  const resting = restingStatus(db, threadId);
  return outcome.status === "failed" && resting.kind === "idle"
    ? { kind: "error", message: outcome.errorMessage ?? "Turn failed" }
    : resting;
};

export const hasOpenQuestion = (db: Database, threadId: string): boolean =>
  restingStatus(db, threadId).kind === "needs-input";

/** Reads a plain option or typed reply as the answer to the card's first question. */
export const answersFrom = (
  approval: Pick<PendingApproval, "questions">,
  response: {
    readonly answers?: UserInputAnswers | undefined;
    readonly customText?: string | undefined;
    readonly optionId?: string | undefined;
  },
): UserInputAnswers => {
  if (response.answers && Object.keys(response.answers).length > 0) return response.answers;
  const first = approval.questions?.[0];
  const reply = response.customText?.trim() || response.optionId;
  return first && reply ? { [first.id]: reply } : {};
};

/**
 * Once no question is left open, queues the answers the agent has not had yet as one message, ahead
 * of messages that were waiting for them.
 * Returns whether it queued any. The caller starts the queue.
 */
export const queueOwedAnswers = (db: Database, threadId: ThreadId): boolean =>
  db.transaction(() => {
    if (hasOpenQuestion(db, threadId)) return false;
    const cards = db
      .query<ApprovalRow, [string]>(
        "SELECT * FROM approvals WHERE thread_id = ? AND follow_up_owed = 1 ORDER BY created_at ASC, rowid ASC",
      )
      .all(threadId)
      .map(rowToApproval);
    if (cards.length === 0) return false;
    db.query("UPDATE approvals SET follow_up_owed = 0 WHERE thread_id = ?").run(threadId);
    if (cards.every((card) => card.dismissed)) return false;
    const queued = enqueueTurn(db, { threadId, prompt: formatQuestionAnswers(cards) });
    moveQueuedTurnToFront(db, threadId, queued.id);
    return true;
  })();

/** Closes the questions left open on a resting thread that can no longer use their answers. */
export const dropOpenQuestions = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
): boolean => {
  if (!hasOpenQuestion(db, threadId)) return false;
  dismissPendingApprovalsForThread(db, eventBus, new Map(), threadId);
  db.query("UPDATE approvals SET follow_up_owed = 0 WHERE thread_id = ?").run(threadId);
  db.query(
    `UPDATE threads SET status_json = '{"kind":"idle"}'
     WHERE id = ? AND json_extract(status_json, '$.kind') = 'needs-input'`,
  ).run(threadId);
  return true;
};
