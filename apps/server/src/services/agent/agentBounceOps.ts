import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentDelegation,
  AgentDelegationQuestion,
  AskDelegationParentInput,
  SendTurnInput,
  ThreadTurn,
  TurnOrigin,
} from "@scuttle/contracts";
import {
  type AgentDelegationId,
  AgentDelegationQuestionId,
  type AgentId,
  type ThreadId,
  type TurnId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import { checkParentControl } from "../antigravityOrchestration.ts";
import type * as EventBus from "../EventBus.ts";
import { type ActiveParentTurn, makeAgentBounceDispatcher } from "./agentBounceDispatcher.ts";
import {
  applyQuestionPatch,
  buildParentTurnOutcomePatch,
  markParentNeedsAttention,
  type QuestionSettlementPatch,
  validateAskInput,
} from "./agentBounceHelpers.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import {
  insertThreadQuestion,
  listPendingQuestionIdsByAgent,
  listQuestionsByDelegationId,
  readDelegationByDelegationId,
  readDelegationById,
  readPendingThreadQuestionForDelegation,
  readThreadQuestionById,
  updateDelegationRow,
  updateThreadQuestionRow,
} from "./agentWorkStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";

export const DEFAULT_ASK_PARENT_TIMEOUT_MS = 300_000;

interface QuestionWaiter {
  readonly question: AgentDelegationQuestion;
  readonly resolve: (settled: AgentDelegationQuestion) => void;
}

export const makeAgentBounceOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
  readonly sendThreadTurn: (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
  readonly interruptThreadTurn: (
    threadId: ThreadId,
    expectedTurnId?: TurnId,
  ) => Effect.Effect<void, unknown>;
  readonly askParentTimeoutMs?: number;
}) => {
  const {
    db,
    eventBus,
    requireAgent,
    sendThreadTurn,
    interruptThreadTurn,
    askParentTimeoutMs = DEFAULT_ASK_PARENT_TIMEOUT_MS,
  } = deps;
  const waiters = new Map<AgentDelegationQuestionId, QuestionWaiter>();
  const questionTimers = new Map<AgentDelegationQuestionId, ReturnType<typeof setTimeout>>();
  const queues = new Map<ThreadId, AgentDelegationQuestionId[]>();
  const activeParentTurns = new Map<TurnId, ActiveParentTurn>();
  let disposed = false;

  const clearQuestionTimer = (questionId: AgentDelegationQuestionId) => {
    const timer = questionTimers.get(questionId);
    if (timer === undefined) return;
    clearTimeout(timer);
    questionTimers.delete(questionId);
  };

  const removeFromQueue = (parentThreadId: ThreadId, questionId: AgentDelegationQuestionId) => {
    const queue = queues.get(parentThreadId);
    if (!queue) return;
    const idx = queue.indexOf(questionId);
    if (idx !== -1) queue.splice(idx, 1);
    if (queue.length === 0) queues.delete(parentThreadId);
  };

  const resolveWaiter = (
    questionId: AgentDelegationQuestionId,
    question: AgentDelegationQuestion,
  ) => {
    const waiter = waiters.get(questionId);
    if (!waiter) return;
    waiters.delete(questionId);
    waiter.resolve(question);
  };

  const interruptTurn = (threadId: ThreadId, turnId: TurnId) => {
    Effect.runFork(interruptThreadTurn(threadId, turnId).pipe(Effect.ignore));
  };

  const interruptActiveParentTurnForQuestion = (
    questionId: AgentDelegationQuestionId,
  ): ThreadId | null => {
    for (const [turnId, entry] of activeParentTurns.entries()) {
      if (entry.questionId !== questionId) continue;
      activeParentTurns.delete(turnId);
      interruptTurn(entry.parentThreadId, turnId);
      return entry.parentThreadId;
    }
    return null;
  };

  const persistPendingPatch = (
    questionId: string,
    patch: QuestionSettlementPatch,
    restoreDelegation: boolean,
  ): AgentDelegationQuestion | null => {
    const current = readThreadQuestionById(db, questionId);
    if (!current) return null;
    if (current.status !== "pending") return current;
    const delegation = readDelegationByDelegationId(db, current.delegationId);
    if (delegation?.remote) return current;
    const updated = applyQuestionPatch(current, patch);
    updateThreadQuestionRow(db, updated);
    if (restoreDelegation && delegation?.status === "waiting_parent") {
      const restored: AgentDelegation = { ...delegation, status: "running" };
      updateDelegationRow(db, restored);
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: restored });
    }
    eventBus.publishSync({ kind: "agent.delegation.question.upserted", question: updated });
    return updated;
  };

  const settlePendingQuestion = (
    questionId: AgentDelegationQuestionId,
    patch: QuestionSettlementPatch,
    options: { readonly restoreDelegation: boolean; readonly fallbackParentThreadId?: ThreadId },
  ): AgentDelegationQuestion | null => {
    clearQuestionTimer(questionId);
    const waiter = waiters.get(questionId);
    const persisted = persistPendingPatch(questionId, patch, options.restoreDelegation);
    const parentThreadId =
      persisted?.parentThreadId ??
      waiter?.question.parentThreadId ??
      options.fallbackParentThreadId;
    if (parentThreadId) removeFromQueue(parentThreadId, questionId);

    const settled = persisted ?? (waiter ? applyQuestionPatch(waiter.question, patch) : null);
    if (settled) resolveWaiter(questionId, settled);
    return settled;
  };

  const settleParentTurnQuestion = (
    parentThreadId: ThreadId,
    questionId: AgentDelegationQuestionId,
    turn: ThreadTurn,
    agentId?: AgentId,
  ) => {
    const question = readThreadQuestionById(db, questionId);
    if (!question || question.status !== "pending") return;
    const outcome = buildParentTurnOutcomePatch(turn);
    if (!outcome.ok) {
      const resolvedAgentId =
        agentId ?? question.agentId ?? readAgentByPrimaryThreadId(db, parentThreadId)?.id;
      if (resolvedAgentId)
        markParentNeedsAttention(db, eventBus, resolvedAgentId, outcome.completedAt);
    }
    settlePendingQuestion(question.id, outcome.patch, { restoreDelegation: true });
  };

  const { triggerPump } = makeAgentBounceDispatcher({
    db,
    eventBus,
    queues,
    activeParentTurns,
    isDisposed: () => disposed,
    removeFromQueue,
    interruptTurn,
    sendThreadTurn,
    settlePendingQuestion,
    settleParentTurnQuestion,
  });

  const cancelPendingQuestion = (
    questionId: AgentDelegationQuestionId,
    error: string,
    options: {
      readonly restoreDelegation: boolean;
      readonly fallbackParentThreadId?: ThreadId;
      readonly pumpAfter?: boolean;
      readonly answer?: string;
    },
  ): AgentDelegationQuestion | null => {
    const interruptedParent = interruptActiveParentTurnForQuestion(questionId);
    const settled = settlePendingQuestion(
      questionId,
      {
        status: "canceled",
        error,
        ...(options.answer ? { answer: options.answer } : {}),
        answeredAt: new Date().toISOString(),
      },
      options,
    );
    const parentThreadId =
      settled?.parentThreadId ?? interruptedParent ?? options.fallbackParentThreadId;
    if (options.pumpAfter !== false && interruptedParent && parentThreadId && !disposed)
      triggerPump(parentThreadId);
    return settled;
  };

  const startQuestionTimer = (parentThreadId: ThreadId, questionId: AgentDelegationQuestionId) => {
    if (askParentTimeoutMs <= 0 || !Number.isFinite(askParentTimeoutMs)) return;
    clearQuestionTimer(questionId);
    const timer = setTimeout(() => {
      questionTimers.delete(questionId);
      cancelPendingQuestion(
        questionId,
        `Timed out after ${askParentTimeoutMs}ms waiting for parent thread.`,
        {
          restoreDelegation: true,
          fallbackParentThreadId: parentThreadId,
        },
      );
    }, askParentTimeoutMs);
    questionTimers.set(questionId, timer);
  };

  const resolveOwnedDelegation = Effect.fn("AgentService.resolveOwnedDelegation")(function* (
    delegationId: AgentDelegationId,
    agentId?: AgentId,
  ) {
    if (agentId) yield* requireAgent(agentId);
    const delegation = agentId
      ? readDelegationById(db, agentId, delegationId)
      : readDelegationByDelegationId(db, delegationId);
    if (!delegation) {
      return yield* notFound("Delegation", delegationId);
    }
    return delegation;
  });

  const enqueueQuestion = ({ parentThreadId, id }: AgentDelegationQuestion) => {
    const queue = queues.get(parentThreadId) ?? [];
    queue.push(id);
    queues.set(parentThreadId, queue);
    triggerPump(parentThreadId);
  };

  const askWithDelegation = Effect.fn("AgentService.askWithDelegation")(function* (
    delegation: AgentDelegation,
    input: AskDelegationParentInput,
    options?: { readonly signal?: AbortSignal },
  ) {
    const inputError = validateAskInput(input);
    if (inputError !== null)
      return yield* new AgentServiceError({ reason: "invalid", detail: inputError });
    const agyBlocked = checkParentControl(db, delegation, "answering a worker's question");
    if (agyBlocked !== null)
      return yield* new AgentServiceError({ reason: "rejected", detail: agyBlocked });
    if (delegation.status !== "running") {
      return yield* new AgentServiceError({
        reason: "rejected",
        detail:
          delegation.status === "waiting_parent"
            ? "Delegation already has a pending question awaiting the parent."
            : `Delegation is "${delegation.status}" and cannot ask parent.`,
      });
    }
    if (delegation.bounceCount >= delegation.maxBounces) {
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: `Bounce limit reached (${delegation.bounceCount}/${delegation.maxBounces}). Stop retrying and report your findings and blockers cleanly.`,
      });
    }
    if (options?.signal?.aborted)
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: "Request aborted before submitting question.",
      });

    const now = new Date().toISOString();
    const trimmedAttempted = input.attempted?.trim();
    const trimmedContext = input.context?.trim();
    const question: AgentDelegationQuestion = {
      id: AgentDelegationQuestionId.make(crypto.randomUUID()),
      delegationId: delegation.id,
      ...omitUndefined({ agentId: delegation.agentId }),
      childThreadId: delegation.childThreadId,
      parentThreadId: delegation.parentThreadId,
      kind: input.kind ?? "other",
      question: input.question.trim(),
      ...omitUndefined({
        attempted: trimmedAttempted || undefined,
        context: trimmedContext || undefined,
      }),
      status: "pending",
      bounceNumber: delegation.bounceCount + 1,
      createdAt: now,
    };
    const waitingDelegation: AgentDelegation = {
      ...delegation,
      status: "waiting_parent",
      bounceCount: delegation.bounceCount + 1,
    };
    db.transaction(() => {
      insertThreadQuestion(db, question);
      updateDelegationRow(db, waitingDelegation);
    })();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: waitingDelegation });
    eventBus.publishSync({ kind: "agent.delegation.question.upserted", question });

    return yield* Effect.callback<AgentDelegationQuestion>((resume) => {
      let detached = false;
      const detachWaiter = (): boolean => {
        if (detached) return false;
        detached = true;
        options?.signal?.removeEventListener("abort", onAbort);
        waiters.delete(question.id);
        return true;
      };
      const finish = (settled: AgentDelegationQuestion) => {
        if (detachWaiter()) resume(Effect.succeed(settled));
      };
      const onAbort = () => {
        if (detachWaiter())
          resume(Effect.succeed(readThreadQuestionById(db, question.id) ?? question));
      };
      waiters.set(question.id, { question, resolve: finish });
      startQuestionTimer(delegation.parentThreadId, question.id);

      if (!isInboundParentThread(db, delegation.parentThreadId)) enqueueQuestion(question);

      if (options?.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
      return Effect.sync(() => {
        detachWaiter();
      });
    });
  });

  const askParentByDelegation = Effect.fn("AgentService.askParentByDelegation")(function* (
    delegationId: AgentDelegationId,
    input: AskDelegationParentInput,
    options?: { readonly signal?: AbortSignal },
  ) {
    return yield* askWithDelegation(yield* resolveOwnedDelegation(delegationId), input, options);
  });

  const askParent = Effect.fn("AgentService.askParent")(function* (
    agentId: AgentId,
    delegationId: AgentDelegationId,
    input: AskDelegationParentInput,
    options?: { readonly signal?: AbortSignal },
  ) {
    return yield* askWithDelegation(
      yield* resolveOwnedDelegation(delegationId, agentId),
      input,
      options,
    );
  });

  const listDelegationQuestionsById = Effect.fn("AgentService.listDelegationQuestionsById")(
    function* (delegationId: AgentDelegationId) {
      yield* resolveOwnedDelegation(delegationId);
      return listQuestionsByDelegationId(db, delegationId);
    },
  );

  const listQuestions = Effect.fn("AgentService.listDelegationQuestions")(function* (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) {
    yield* resolveOwnedDelegation(delegationId, agentId);
    return listQuestionsByDelegationId(db, delegationId);
  });

  const handlePrimaryOrParentTurnSettled = (turn: ThreadTurn): boolean => {
    const active = activeParentTurns.get(turn.id);
    if (active) {
      activeParentTurns.delete(turn.id);
      settleParentTurnQuestion(active.parentThreadId, active.questionId, turn, active.agentId);
      triggerPump(active.parentThreadId);
      return true;
    }
    if (queues.has(turn.threadId) || readAgentByPrimaryThreadId(db, turn.threadId) !== null)
      triggerPump(turn.threadId);
    return false;
  };

  const answerQuestion = Effect.fn("AgentService.answerDelegationQuestion")(function* (
    delegationId: AgentDelegationId,
    parentThreadId: ThreadId,
    answer: string,
  ) {
    const delegation = yield* resolveOwnedDelegation(delegationId);
    const name = delegation.key ?? delegation.id;
    const reject = (detail: string) => new AgentServiceError({ reason: "rejected", detail });
    if (delegation.parentThreadId !== parentThreadId) {
      return yield* reject(`Only the thread that delegated ${name} can answer its questions.`);
    }
    const pending = readPendingThreadQuestionForDelegation(db, delegation.id);
    if (!pending) {
      return yield* reject(
        `${name} has no pending question (status "${delegation.status}"). It may have timed out; send your answer with scuttle_task_message.`,
      );
    }
    // The reply of a bounce turn that carries this question must not replace the explicit answer.
    for (const [turnId, entry] of activeParentTurns) {
      if (entry.questionId === pending.id) activeParentTurns.delete(turnId);
    }
    const settled = settlePendingQuestion(
      pending.id,
      { status: "answered", answer: answer.trim(), answeredAt: new Date().toISOString() },
      { restoreDelegation: true },
    );
    triggerPump(parentThreadId);
    return settled ?? pending;
  });

  const cancelForDelegation = (
    delegationId: AgentDelegationId,
    error: string,
    options?: { readonly restoreDelegation?: boolean; readonly answer?: string },
  ) => {
    const pendingId =
      readPendingThreadQuestionForDelegation(db, delegationId)?.id ??
      Array.from(waiters.values()).find((w) => w.question.delegationId === delegationId)?.question
        .id;
    if (pendingId)
      cancelPendingQuestion(pendingId, error, {
        restoreDelegation: options?.restoreDelegation ?? false,
        ...(options?.answer ? { answer: options.answer } : {}),
      });
  };

  const cancelPendingForAgent = (agentId: AgentId, reason: string) => {
    const questionIds = new Set<AgentDelegationQuestionId>();
    for (const entry of activeParentTurns.values())
      if (entry.agentId === agentId) questionIds.add(entry.questionId);
    for (const waiter of waiters.values())
      if (waiter.question.agentId === agentId) questionIds.add(waiter.question.id);
    for (const qid of listPendingQuestionIdsByAgent(db, agentId)) questionIds.add(qid);
    for (const questionId of questionIds)
      cancelPendingQuestion(questionId, reason, { restoreDelegation: false, pumpAfter: false });
  };

  const dispose = () => {
    disposed = true;
    for (const timer of questionTimers.values()) clearTimeout(timer);
    questionTimers.clear();
    const now = new Date().toISOString();
    for (const [questionId, waiter] of Array.from(waiters.entries())) {
      try {
        settlePendingQuestion(
          questionId,
          { status: "canceled", error: "Server shutting down.", answeredAt: now },
          { restoreDelegation: true, fallbackParentThreadId: waiter.question.parentThreadId },
        );
      } catch {
        waiters.delete(questionId);
      }
    }
    waiters.clear();
    queues.clear();
    activeParentTurns.clear();
  };

  return {
    enqueueQuestion,
    askParent,
    askParentByDelegation,
    answerQuestion,
    listQuestions,
    listDelegationQuestionsById,
    handlePrimaryOrParentTurnSettled,
    cancelForDelegation,
    cancelPendingForAgent,
    dispose,
  };
};
