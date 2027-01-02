import type { Database } from "bun:sqlite";
import type { PendingApproval, Thread, ThreadStatus, UserInputQuestion } from "@scuttle/contracts";
import { ApprovalId, type ThreadId, TurnId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import type { ApprovalDecision } from "../providers/types.ts";
import { readActiveDelegationByChildThread } from "./agent/agentWorkStore.ts";
import type * as EventBus from "./EventBus.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { answersFrom } from "./openQuestions.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { DISMISSED_OPTION_ID } from "./threadApprovals.ts";
import type { AskUserInput, AskUserResult } from "./threadServiceTypes.ts";
import { readApprovalById, readTurnStartedAt } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import { insertApprovalRow } from "./turnRunnerHelpers.ts";

const DISMISSED: AskUserResult = { answered: false, dismissed: true, answers: {} };

const ASKED: AskUserResult = {
  status: "asked",
  next: "The user sees the question card now. Continue independent work. End your turn when nothing else can proceed. Their answers arrive as their next message. If they dismiss the card, nothing arrives until they write to you.",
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

/**
 * Shows the user a question card. The call returns at once, because a provider may cap how long a
 * tool can run, and the answers start the thread's next turn. A worker's call waits for them, since
 * its report goes out when its turn ends.
 */
export const askUserOnThread = Effect.fn("askUser.askUserOnThread")(function* (deps: {
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly isDisposed?: () => boolean;
  readonly threadId: ThreadId;
  readonly input: AskUserInput;
  /** Aborts when the caller stops waiting for its result. */
  readonly requestSignal?: AbortSignal | undefined;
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
  if (active?.controller.signal.aborted) return DISMISSED;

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

  if (readActiveDelegationByChildThread(db, threadId) === null) {
    insertApprovalRow(db, approval, undefined, true);
    eventBus.publishSync({ kind: "approval.updated", approval });
    updateThreadStatus(threadId, {
      kind: "needs-input",
      approvalId,
      ...(active ? {} : { turnEnded: true }),
    });
    return ASKED;
  }

  insertApprovalRow(db, approval);
  const signals = [active?.controller.signal, deps.requestSignal].filter(
    (signal) => signal !== undefined,
  );
  const signal = AbortSignal.any(signals);

  const dismissPendingRow = () => {
    if (deps.isDisposed?.()) return;
    const changed = db
      .query(
        "UPDATE approvals SET status = 'resolved', selected_option_id = ?, dismissed = 1, resolved_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(DISMISSED_OPTION_ID, new Date().toISOString(), approvalId);
    if (changed.changes === 0) return;
    logRuntimeEvent({
      event: "approval.resolved",
      threadId,
      approvalId,
      kind: "question",
      outcome: "dismissed",
    });
    const updated = readApprovalById(db, approvalId);
    if (updated) eventBus.publishSync({ kind: "approval.updated", approval: updated });
    const startedAt = readTurnStartedAt(db, turnId);
    if (startedAt !== null && active && !active.controller.signal.aborted) {
      updateThreadStatus(threadId, { kind: "running", startedAt, phase: "working" });
    }
  };

  const decision = yield* Effect.promise(
    () =>
      new Promise<ApprovalDecision>((resolve) => {
        const settle = (value: ApprovalDecision) => {
          signal.removeEventListener("abort", onAbort);
          pendingApprovals.delete(approvalId);
          if (value.dismissed) dismissPendingRow();
          resolve(value);
        };
        const onAbort = () => settle({ optionId: "", dismissed: true });
        pendingApprovals.set(approvalId, { threadId, turnId, resolve: settle });
        eventBus.publishSync({ kind: "approval.updated", approval });
        updateThreadStatus(threadId, { kind: "needs-input", approvalId });
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }),
  );

  if (decision.dismissed) return DISMISSED;
  return {
    answered: true,
    dismissed: false,
    answers: answersFrom(approval, decision),
  } satisfies AskUserResult;
});
