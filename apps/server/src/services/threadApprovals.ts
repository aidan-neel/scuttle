import type { Database } from "bun:sqlite";
import type {
  PendingApproval,
  RespondApprovalInput,
  Thread,
  ThreadStatus,
} from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import type * as EventBus from "./EventBus.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { readApprovalById, readTurnStartedAt } from "./turnQueries.ts";
import type { PendingApprovalResolver } from "./turnRunner.ts";

export const isValidApprovalResponse = (response: RespondApprovalInput): boolean =>
  response.optionId !== undefined || response.answers !== undefined || response.dismissed === true;

export const approvalOutcome = (kind: PendingApproval["kind"], response: RespondApprovalInput) => {
  if (response.dismissed) return "dismissed";
  if (kind === "question") return "answered";
  if (response.optionId === "allow") return "allowed";
  if (response.optionId === "deny" || response.optionId === "decline") return "denied";
  return "selected";
};

export const DISMISSED_OPTION_ID = "__dismissed__";

interface PendingApprovalKeyRow {
  readonly id: string;
  readonly thread_id: string;
  readonly kind: string;
}

const dismissPendingApprovals = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly where: string;
  readonly params: string[];
  readonly matches: (entry: PendingApprovalResolver) => boolean;
}): number => {
  const { db, eventBus, pendingApprovals, where, params, matches } = input;
  const rows = db
    .query<PendingApprovalKeyRow, string[]>(
      `SELECT id, thread_id, kind FROM approvals WHERE ${where} AND status = 'pending'`,
    )
    .all(...params);
  if (rows.length > 0) {
    const now = new Date().toISOString();
    db.query(
      `UPDATE approvals SET status = 'resolved', selected_option_id = ?, dismissed = 1, follow_up_owed = 0, resolved_at = ? WHERE ${where} AND status = 'pending'`,
    ).run(DISMISSED_OPTION_ID, now, ...params);
    for (const row of rows) {
      logRuntimeEvent({
        event: "approval.resolved",
        threadId: ThreadId.make(row.thread_id),
        approvalId: ApprovalId.make(row.id),
        kind: row.kind === "question" ? "question" : "permission",
        outcome: "dismissed",
      });
    }
  }
  for (const [approvalId, entry] of [...pendingApprovals.entries()]) {
    if (!matches(entry)) continue;
    pendingApprovals.delete(approvalId);
    entry.resolve({ optionId: "", dismissed: true });
  }
  for (const row of rows) {
    const approval = readApprovalById(db, ApprovalId.make(row.id));
    if (approval) eventBus.publishSync({ kind: "approval.updated", approval });
  }
  return rows.length;
};

/** Ends the calls that wait on this turn. A question that outlives the turn stays open unless asked. */
export const dismissPendingApprovalsForTurn = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  pendingApprovals: Map<string, PendingApprovalResolver>,
  turnId: TurnId,
  options?: { readonly openQuestions: boolean },
): number =>
  dismissPendingApprovals({
    db,
    eventBus,
    pendingApprovals,
    where: options?.openQuestions ? "turn_id = ?" : "turn_id = ? AND follow_up_owed = 0",
    params: [turnId],
    matches: (entry) => entry.turnId === turnId,
  });

export const dismissPendingApprovalsForThread = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  pendingApprovals: Map<string, PendingApprovalResolver>,
  threadId: ThreadId,
  exceptTurnId?: TurnId,
): number =>
  dismissPendingApprovals({
    db,
    eventBus,
    pendingApprovals,
    where: exceptTurnId === undefined ? "thread_id = ?" : "thread_id = ? AND turn_id != ?",
    params: exceptTurnId === undefined ? [threadId] : [threadId, exceptTurnId],
    matches: (entry) =>
      entry.threadId === threadId && (exceptTurnId === undefined || entry.turnId !== exceptTurnId),
  });

export const resolvePendingApproval = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly threadId: ThreadId;
  readonly approvalId: ApprovalId;
  readonly response: RespondApprovalInput;
}): boolean => {
  const { db, eventBus, pendingApprovals, updateThreadStatus, threadId, approvalId, response } =
    input;
  if (!isValidApprovalResponse(response)) return false;
  const resolver = pendingApprovals.get(approvalId);
  if (!resolver || resolver.threadId !== threadId) return false;
  pendingApprovals.delete(approvalId);
  const selectedOptionId = response.optionId ?? (response.dismissed ? DISMISSED_OPTION_ID : null);
  const answersJson = response.answers ? JSON.stringify(response.answers) : null;
  const dismissedFlag = response.dismissed ? 1 : 0;
  db.query(
    "UPDATE approvals SET status = 'resolved', selected_option_id = ?, answers_json = ?, dismissed = ?, resolved_at = ? WHERE id = ?",
  ).run(selectedOptionId, answersJson, dismissedFlag, new Date().toISOString(), approvalId);
  const approval = readApprovalById(db, approvalId);
  if (approval) {
    logRuntimeEvent({
      event: "approval.resolved",
      threadId,
      approvalId,
      kind: approval.kind,
      outcome: approvalOutcome(approval.kind, response),
    });
    eventBus.publishSync({ kind: "approval.updated", approval });
  }
  const startedAt = readTurnStartedAt(db, resolver.turnId);
  if (startedAt !== null) {
    updateThreadStatus(threadId, { kind: "running", startedAt, phase: "working" });
  }
  resolver.resolve({
    optionId: response.optionId ?? "",
    customText: response.customText || undefined,
    answers: response.answers,
    dismissed: response.dismissed || undefined,
  });
  return true;
};
