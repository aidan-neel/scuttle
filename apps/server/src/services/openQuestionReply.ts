import type { Database } from "bun:sqlite";
import type { RespondApprovalInput, Thread, ThreadStatus } from "@scuttle/contracts";
import type { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import type * as EventBus from "./EventBus.ts";
import { stopsRun } from "./governance/runGovernor.ts";
import { answersFrom, hasOpenQuestion, queueOwedAnswers, restingStatus } from "./openQuestions.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { approvalOutcome, DISMISSED_OPTION_ID } from "./threadApprovals.ts";
import { publishQueue, type QueueDrainOutcome } from "./threadQueueDispatch.ts";
import { hasQueuedTurns } from "./threadQueueStore.ts";
import { readThreadById } from "./threadStore.ts";
import {
  type ApprovalRow,
  readApprovalById,
  readTurnStartedAt,
  rowToApproval,
} from "./turnQueries.ts";

/** Answers or dismisses a question no call is waiting on. Returns false when it is not open. */
export const respondToOpenQuestion = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, { readonly turnId: string }>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly drainQueue: (threadId: ThreadId) => Promise<QueueDrainOutcome>;
  readonly isDisposed: () => boolean;
  readonly threadId: ThreadId;
  readonly approvalId: ApprovalId;
  readonly response: RespondApprovalInput;
}): boolean => {
  const { db, eventBus, threadId, approvalId, response, updateThreadStatus } = input;
  const row = db
    .query<ApprovalRow, [string, string]>(
      "SELECT * FROM approvals WHERE id = ? AND thread_id = ? AND status = 'pending' AND follow_up_owed = 1",
    )
    .get(approvalId, threadId);
  if (!row) return false;

  const card = rowToApproval(row);
  const given = response.dismissed === true ? null : answersFrom(card, response);
  const dismissed = given === null || (card.budget !== undefined && stopsRun(given));
  const answers = dismissed ? null : given;
  const queued = db.transaction(() => {
    db.query(
      "UPDATE approvals SET status = 'resolved', selected_option_id = ?, answers_json = ?, dismissed = ?, resolved_at = ? WHERE id = ?",
    ).run(
      dismissed ? DISMISSED_OPTION_ID : (response.optionId ?? null),
      answers && JSON.stringify(answers),
      dismissed ? 1 : 0,
      new Date().toISOString(),
      approvalId,
    );
    return queueOwedAnswers(db, threadId);
  })();
  logRuntimeEvent({
    event: "approval.resolved",
    threadId,
    approvalId,
    kind: "question",
    outcome: approvalOutcome("question", { ...response, dismissed }),
  });
  const approval = readApprovalById(db, approvalId);
  if (approval) eventBus.publishSync({ kind: "approval.updated", approval });

  const showStatus = () => {
    const active = input.activeRuns.get(threadId);
    const resting = restingStatus(db, threadId);
    if (!active) return void updateThreadStatus(threadId, resting);
    if (resting.kind === "needs-input") {
      const { kind, approvalId: next } = resting;
      return void updateThreadStatus(threadId, { kind, approvalId: next });
    }
    const startedAt = readTurnStartedAt(db, active.turnId);
    if (startedAt !== null) {
      updateThreadStatus(threadId, { kind: "running", startedAt, phase: "working" });
    }
  };

  // Messages the user queued behind the question can go now, even when it was dismissed.
  const released = !hasOpenQuestion(db, threadId) && hasQueuedTurns(db, threadId);
  if (!released || input.activeRuns.has(threadId)) {
    showStatus();
    if (queued) publishQueue(db, eventBus, threadId);
    return true;
  }
  // The new turn sets the status, so the thread never reads as finished on the way there.
  void input
    .drainQueue(threadId)
    .catch(() => ({ kind: "idle" }) as const)
    .then((outcome) => {
      if (outcome.kind === "started" || input.isDisposed()) return;
      if (readThreadById(db, threadId)?.status.kind === "needs-input") showStatus();
      publishQueue(db, eventBus, threadId);
    });
  return true;
};
