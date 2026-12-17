import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  PendingApproval,
  RespondApprovalInput,
  Thread,
  ThreadStatus,
  UserInputQuestion,
} from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { ApprovalDecision } from "../providers/types.ts";
import type * as EventBus from "./EventBus.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import type { AskUserInput, AskUserResult } from "./threadServiceTypes.ts";
import { readApprovalById, readTurnStartedAt } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { insertApprovalRow } from "./turnRunnerHelpers.ts";

export const isValidApprovalResponse = (response: RespondApprovalInput): boolean =>
  response.optionId !== undefined || response.answers !== undefined || response.dismissed === true;

const approvalOutcome = (kind: PendingApproval["kind"], response: RespondApprovalInput) => {
  if (response.dismissed) return "dismissed";
  if (kind === "question") return "answered";
  if (response.optionId === "allow") return "allowed";
  if (response.optionId === "deny" || response.optionId === "decline") return "denied";
  return "selected";
};

const DISMISSED_OPTION_ID = "__dismissed__";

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
      `UPDATE approvals SET status = 'resolved', selected_option_id = ?, dismissed = 1, resolved_at = ? WHERE ${where} AND status = 'pending'`,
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

export const dismissPendingApprovalsForTurn = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  pendingApprovals: Map<string, PendingApprovalResolver>,
  turnId: TurnId,
): number =>
  dismissPendingApprovals({
    db,
    eventBus,
    pendingApprovals,
    where: "turn_id = ?",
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
  const selectedOptionId = response.optionId ?? (response.dismissed ? "__dismissed__" : null);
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

const normalizeQuestions = (raw: AskUserInput["questions"]): ReadonlyArray<UserInputQuestion> => {
  const usedIds = new Set<string>();
  return raw.map((q, index) => {
    const baseId = q.id?.trim() || q.header?.trim() || `q${index + 1}`;
    const id = usedIds.has(baseId) ? `${baseId}_${index + 1}` : baseId;
    usedIds.add(id);
    const header = q.header?.trim();
    return {
      id,
      ...(header ? { header } : {}),
      question: q.question,
      options: q.options.map((opt) => ({
        id: opt.label,
        label: opt.label,
        ...(opt.description !== undefined && opt.description.length > 0
          ? { description: opt.description }
          : {}),
      })),
      ...omitUndefined({ multiSelect: q.multiSelect }),
      allowCustom: q.allowCustom ?? true,
    };
  });
};

export const askUserOnThread = Effect.fn("threadApprovals.askUserOnThread")(function* (deps: {
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly isDisposed?: () => boolean;
  readonly threadId: ThreadId;
  readonly input: AskUserInput;
}) {
  const { db, eventBus, activeRuns, pendingApprovals, updateThreadStatus, threadId, input } = deps;
  if (input.questions.length === 0) {
    return yield* Effect.fail("At least one question is required.");
  }
  const active = activeRuns.get(threadId);
  const latestTurnId =
    active?.turnId ??
    db
      .query<{ readonly id: string }, [string]>(
        "SELECT id FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
      )
      .get(threadId)?.id;
  if (!latestTurnId) {
    return yield* Effect.fail("No turn found on thread to attach question.");
  }
  const turnId = TurnId.make(latestTurnId);
  const signal = active?.controller.signal;
  if (signal?.aborted) {
    return { answered: false, dismissed: true, answers: {} } satisfies AskUserResult;
  }

  const questions = normalizeQuestions(input.questions);
  const first = questions[0];
  const approvalId = ApprovalId.make(crypto.randomUUID());
  const approval: PendingApproval = {
    id: approvalId,
    threadId,
    turnId,
    kind: "question",
    assistantMessageOffset: deps.liveTurnBuffer.assistantMessageLength(turnId),
    title: input.title?.trim() || first?.header || "Agent has a question",
    ...(first?.question ? { description: first.question } : {}),
    options: first ? [...first.options] : [],
    questions,
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  insertApprovalRow(db, approval);

  const dismissPendingRow = () => {
    if (deps.isDisposed?.()) return;
    const changed = db
      .query(
        "UPDATE approvals SET status = 'resolved', selected_option_id = '__dismissed__', dismissed = 1 WHERE id = ? AND status = 'pending'",
      )
      .run(approvalId);
    if (changed.changes > 0) {
      logRuntimeEvent({
        event: "approval.resolved",
        threadId,
        approvalId,
        kind: "question",
        outcome: "dismissed",
      });
      const updated = readApprovalById(db, approvalId);
      if (updated) eventBus.publishSync({ kind: "approval.updated", approval: updated });
    }
  };

  const decision = yield* Effect.promise(
    () =>
      new Promise<ApprovalDecision>((resolve) => {
        if (signal?.aborted) {
          dismissPendingRow();
          resolve({ optionId: "", dismissed: true });
          return;
        }
        let settled = false;
        const settle = (value: ApprovalDecision) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener("abort", onAbort);
          pendingApprovals.delete(approvalId);
          if (value.dismissed) dismissPendingRow();
          resolve(value);
        };
        const onAbort = () => settle({ optionId: "", dismissed: true });
        pendingApprovals.set(approvalId, { threadId, turnId, resolve: settle });
        signal?.addEventListener("abort", onAbort, { once: true });
        eventBus.publishSync({ kind: "approval.updated", approval });
        updateThreadStatus(threadId, { kind: "needs-input", approvalId });
      }),
  );

  if (decision.dismissed) {
    return { answered: false, dismissed: true, answers: {} } satisfies AskUserResult;
  }
  const answers: Record<string, string | ReadonlyArray<string>> = {};
  if (decision.answers && Object.keys(decision.answers).length > 0) {
    for (const [k, v] of Object.entries(decision.answers)) {
      answers[k] = Array.isArray(v) ? [...v] : v;
    }
  } else if (first) {
    const fallback = decision.customText?.trim() || decision.optionId;
    if (fallback) answers[first.id] = fallback;
  }
  return { answered: true, dismissed: false, answers } satisfies AskUserResult;
});
