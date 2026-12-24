import type { Database } from "bun:sqlite";
import {
  resolveEffectiveModelTiers,
  type Agent,
  type AgentDelegation,
  type AgentDelegationKind,
  type AgentDelegationQuestion,
  type AgentModelRole,
  type CreateThreadDelegationInput,
  type ModelSelection,
  type Project,
  type ProviderSnapshot,
  type SendTurnInput,
  type ThreadTurn,
  type TurnOrigin,
} from "@scuttle/contracts";
import type {
  AgentDelegationId,
  AgentDelegationQuestionId,
  AgentId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import type * as EventBus from "../EventBus.ts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import { readThreadById } from "../threadStore.ts";
import { readTurnFinalReport } from "../turnQueries.ts";
import {
  hasRunningTurnOnThread,
  markParentNeedsAttention,
  type QuestionSettlementPatch,
  readSettledTurn,
} from "./agentBounceHelpers.ts";
import { readAgentById, readAgentByPrimaryThreadId, updateAgentRow } from "./agentStore.ts";
import {
  formatDelegationMention,
  readDelegationByDelegationId,
  readThreadQuestionById,
  updateDelegationRow,
  updateThreadQuestionRow,
} from "./agentWorkStore.ts";
import { advanceLinkedIssue } from "./agentIssueTransitions.ts";
import {
  ASK_PARENT_TOOL_HINT,
  finishBeforeReplySection,
  prWorkflowSection,
  worktreeBoundarySection,
} from "./workerBrief.ts";
import { USER_NOTE_CLOSE, USER_NOTE_OPEN } from "@scuttle/shared/questionReply";
import type { AgentServiceError } from "./errors.ts";
import { AGENT_SUMMARY_LIMIT } from "./agentReplySummary.ts";
import type { CompletionVerdict } from "./completionCheck.ts";
import { resolveRoleModel } from "./roleModels.ts";

export interface ActiveParentTurn {
  readonly parentThreadId: ThreadId;
  readonly agentId?: AgentId;
  readonly questionId: AgentDelegationQuestionId;
}

export const extractPrFromText = (
  text: string,
): { readonly url?: string; readonly number?: number } => {
  const match = /https:\/\/[^\s)>]+?\/(?:pull|merge_requests)\/(\d+)/.exec(text);
  if (match === null) return {};
  const num = Number.parseInt(match[1]!, 10);
  return { url: match[0], ...(Number.isFinite(num) ? { number: num } : {}) };
};

const SUMMARY_LIMIT = 1_500;
const BUSY_PARENT_RETRY_MS = 50;

export const finalReportTail = (text: string, limit = SUMMARY_LIMIT): string => {
  if (text.length <= limit) return text;
  const tail = text.slice(-limit);
  const paragraph = tail.indexOf("\n\n");
  const snapped =
    paragraph >= 0 && tail.length - paragraph > 300 ? tail.slice(paragraph + 2) : tail;
  return `...${snapped.trimStart()}`;
};

export const summarizeTurnOutput = (
  turn: ThreadTurn,
  fallbackStatus: string,
  finalReport?: string,
): string => {
  const text = finalReport ?? turn.assistantMessage.trim();
  const report = text.length > 0 ? finalReportTail(text) : "";
  const error = turn.error?.trim().slice(0, 500) ?? "";
  // The parent's delta shows only the start of a summary, so a failure states its cause first.
  if (error.length > 0) return report ? `${error}\n\nLast output:\n${report}` : error;
  if (report.length > 0) return report;
  return `Delegation ${fallbackStatus}.`;
};

const settledStatus = (turn: ThreadTurn, verdict: CompletionVerdict) => {
  if (turn.status === "completed")
    return verdict.kind === "verified" ? "completed" : "needs_review";
  return turn.status === "failed" ? "failed" : "canceled";
};

const verdictLines = (
  status: AgentDelegation["status"],
  verdict: CompletionVerdict,
): ReadonlyArray<string> => {
  if (status === "needs_review" && verdict.kind === "needs_review")
    return [
      `Needs review, because Scuttle could not verify the work: ${verdict.reasons.join(" ")}`,
    ];
  return verdict.kind === "verified" ? verdict.notes : [];
};

export const settleChildDelegationOutcome = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  turn: ThreadTurn,
  delegation: AgentDelegation,
  leftActive: (parentThreadId: ThreadId) => void,
  verdict: CompletionVerdict = { kind: "verified", notes: [] },
): void => {
  const latest = readDelegationByDelegationId(db, delegation.id) ?? delegation;
  const status = settledStatus(turn, verdict);
  const completedAt = turn.completedAt ?? new Date().toISOString();
  const finalReport = readTurnFinalReport(db, turn.id);
  const report = summarizeTurnOutput(turn, status, finalReport);
  const resultSummary = [...verdictLines(status, verdict), report].join("\n\n");
  const prUrl = extractPrFromText(turn.assistantMessage).url ?? latest.prUrl;
  const nextDelegation: AgentDelegation = {
    ...latest,
    status,
    resultSummary,
    completedAt,
    ...(prUrl ? { prUrl } : {}),
  };
  db.transaction(() => {
    updateDelegationRow(db, nextDelegation);
    leftActive(nextDelegation.parentThreadId);
  })();
  eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: nextDelegation });
  advanceLinkedIssue(db, eventBus, nextDelegation, extractPrFromText(prUrl ?? ""));
  if (delegation.agentId) {
    const parent = readAgentById(db, delegation.agentId);
    if (parent && parent.primaryThreadId === delegation.parentThreadId) {
      const nextAgent: Agent = {
        ...parent,
        lastSummary: `[${delegation.title}]\n\n${(finalReport?.trim() || resultSummary).slice(0, AGENT_SUMMARY_LIMIT)}`,
        needsAttention: true,
        updatedAt: completedAt,
      };
      updateAgentRow(db, nextAgent);
      eventBus.publishSync({ kind: "agent.upserted", agent: nextAgent });
    }
  }
};

export const buildThreadDelegationBrief = (input: {
  readonly project: Project;
  readonly delegationId: AgentDelegationId;
  readonly maxBounces: number;
  readonly kind: AgentDelegationKind;
  readonly title: string;
  readonly brief: string;
  readonly isWorktree?: boolean;
  readonly sharedBranch?: string | undefined;
  readonly crewSection?: ReadonlyArray<string>;
}): string =>
  [
    `You are a delegated worker on project **${input.project.name}** (\`${input.project.path}\`).`,
    `Task (${input.kind}): ${input.title}`,
    `Delegation ID: ${input.delegationId}`,
    "",
    "## Brief",
    input.brief,
    ...worktreeBoundarySection(input.isWorktree === true, input.sharedBranch),
    ...prWorkflowSection(input.kind),
    ...finishBeforeReplySection,
    ...(input.crewSection ?? []),
    ...(input.maxBounces > 0
      ? [
          "",
          "## Asking Your Parent Thread",
          ASK_PARENT_TOOL_HINT,
          `Ask your parent thread if blocked (budget ${input.maxBounces}): \`POST "$SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/ask"\` with \`{"kind":"missing_context","question":"...","attempted":"...","context":"..."}\`. Poll \`GET "$SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/questions"\` on disconnect.`,
        ]
      : []),
  ].join("\n");

export const resolveDelegationModelSelection = (input: {
  readonly db: Database;
  readonly snapshots: ReadonlyArray<ProviderSnapshot>;
  readonly fallback: ModelSelection;
  readonly projectId: Project["id"];
  readonly agent: Agent | null;
  readonly role: AgentModelRole;
  readonly explicitSelection?: ModelSelection | undefined;
  readonly providerId?: CreateThreadDelegationInput["providerId"] | undefined;
  readonly model?: string | undefined;
  readonly effort?: CreateThreadDelegationInput["effort"] | undefined;
}): ModelSelection | { readonly missingProviderId: string } => {
  if (input.explicitSelection) return input.explicitSelection;
  if (input.providerId || input.model) {
    const snap = input.providerId
      ? input.snapshots.find((s) => s.id === input.providerId)
      : (input.snapshots.find((s) => s.enabled && s.models.some((m) => m.slug === input.model)) ??
        input.snapshots.find((s) => s.id === input.fallback.providerId));
    if (input.providerId && !snap) return { missingProviderId: input.providerId };
    const target = snap ?? input.snapshots[0];
    const effort = input.effort ?? input.fallback.effort;
    return {
      providerId: target ? target.id : input.fallback.providerId,
      providerKind: target ? target.kind : input.fallback.providerKind,
      model: input.model ?? target?.defaultModel ?? target?.models[0]?.slug ?? input.fallback.model,
      ...(effort ? { effort } : {}),
    };
  }
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(input.db), {
    projectId: input.projectId,
    ...(input.agent ? { agentId: input.agent.id } : {}),
  });
  const resolved = resolveRoleModel(tiers, input.agent, input.role)?.model ?? input.fallback;
  return input.effort ? { ...resolved, effort: input.effort } : resolved;
};

const formatParentQuestionPrompt = (
  delegation: AgentDelegation | null,
  question: AgentDelegationQuestion,
): string => {
  const header = delegation
    ? `Worker question from ${formatDelegationMention(delegation)} (${delegation.role} / ${delegation.kind}, delegation \`${delegation.id}\`, bounce ${question.bounceNumber}/${delegation.maxBounces}):`
    : `Worker question (delegation \`${question.delegationId}\`, bounce ${question.bounceNumber}):`;
  const lines = [
    header,
    `Kind: \`${question.kind}\` (question \`${question.id}\`)`,
    "",
    "Question:",
    question.question,
  ];
  if (question.attempted) {
    lines.push("", "What the worker already attempted:", question.attempted);
  }
  if (question.context) {
    lines.push("", "Additional context:", question.context);
  }
  lines.push(
    "",
    delegation?.remote
      ? `Send your decision to the waiting remote worker with scuttle_task_answer using delegationId "${delegation.id}".`
      : "Reply directly in this message with the concrete answer, decision, or fix guidance, or tell the worker to stop cleanly. Do not call `POST .../cancel` from inside this reply turn; your response goes straight back to the waiting worker so it can resume.",
    `The user does not see this reply. If they should hear something now, such as a merged PR or a red main branch, put it after the answer as ${USER_NOTE_OPEN}your message to the user${USER_NOTE_CLOSE}. Scuttle shows it to them as a normal message here and never sends it to the worker. Leave it out when you only answer the worker.`,
    "Results of settled workers that the Scuttle delta lists in this turn come up again in a turn the user sees, so report on them there.",
  );
  return lines.join("\n");
};

export const makeAgentBounceDispatcher = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly queues: Map<ThreadId, AgentDelegationQuestionId[]>;
  readonly activeParentTurns: Map<TurnId, ActiveParentTurn>;
  readonly isDisposed: () => boolean;
  readonly removeFromQueue: (
    parentThreadId: ThreadId,
    questionId: AgentDelegationQuestionId,
  ) => void;
  readonly interruptTurn: (threadId: ThreadId, turnId: TurnId) => void;
  readonly sendThreadTurn: (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
  readonly settlePendingQuestion: (
    questionId: AgentDelegationQuestionId,
    patch: QuestionSettlementPatch,
    options: { readonly restoreDelegation: boolean; readonly fallbackParentThreadId?: ThreadId },
  ) => AgentDelegationQuestion | null;
  readonly settleParentTurnQuestion: (
    parentThreadId: ThreadId,
    questionId: AgentDelegationQuestionId,
    turn: ThreadTurn,
    agentId?: AgentId,
  ) => void;
}) => {
  const {
    db,
    eventBus,
    queues,
    activeParentTurns,
    isDisposed,
    removeFromQueue,
    interruptTurn,
    sendThreadTurn,
    settlePendingQuestion,
    settleParentTurnQuestion,
  } = deps;
  const pumpingThreads = new Set<ThreadId>();
  const pendingRetries = new Set<ThreadId>();

  const hasActiveParentTurnForThread = (parentThreadId: ThreadId): boolean => {
    for (const entry of activeParentTurns.values()) {
      if (entry.parentThreadId === parentThreadId) return true;
    }
    return false;
  };

  const failQueuedQuestions = (parentThreadId: ThreadId, detail: string) => {
    const queue = [...(queues.get(parentThreadId) ?? [])];
    const now = new Date().toISOString();
    for (const qid of queue) {
      settlePendingQuestion(
        qid,
        { status: "failed", error: detail, answeredAt: now },
        { restoreDelegation: true, fallbackParentThreadId: parentThreadId },
      );
    }
  };

  const dispatchQueuedQuestion = async (
    parentThreadId: ThreadId,
    question: AgentDelegationQuestion,
  ): Promise<"dispatched" | "busy" | "settled"> => {
    const delegation = readDelegationByDelegationId(db, question.delegationId);
    const prompt = formatParentQuestionPrompt(delegation, question);
    const result = await Effect.runPromise(
      sendThreadTurn(parentThreadId, { prompt }, { origin: "bounce" }).pipe(Effect.result),
    );
    if (isDisposed()) return "busy";

    const agentId =
      question.agentId ?? readAgentByPrimaryThreadId(db, parentThreadId)?.id ?? undefined;

    if (result._tag === "Failure") {
      const detail = result.failure.message;
      if (detail.includes("already has a turn running")) return "busy";
      const now = new Date().toISOString();
      if (agentId) markParentNeedsAttention(db, eventBus, agentId, now);
      settlePendingQuestion(
        question.id,
        { status: "failed", error: detail, answeredAt: now },
        { restoreDelegation: true, fallbackParentThreadId: parentThreadId },
      );
      return "settled";
    }

    const turn = result.success;
    removeFromQueue(parentThreadId, question.id);
    const refreshed = readThreadQuestionById(db, question.id);
    if (!refreshed || refreshed.status !== "pending") {
      interruptTurn(parentThreadId, turn.id);
      return "settled";
    }

    const settledTurn = readSettledTurn(db, parentThreadId, turn.id);
    if (settledTurn) {
      settleParentTurnQuestion(parentThreadId, question.id, settledTurn, agentId);
      return "settled";
    }

    activeParentTurns.set(turn.id, {
      parentThreadId,
      ...(agentId ? { agentId } : {}),
      questionId: question.id,
    });
    const linked: AgentDelegationQuestion = { ...refreshed, parentTurnId: turn.id };
    updateThreadQuestionRow(db, linked);
    eventBus.publishSync({ kind: "agent.delegation.question.upserted", question: linked });
    return "dispatched";
  };

  const pumpThreadQueue = async (parentThreadId: ThreadId): Promise<void> => {
    if (
      isDisposed() ||
      isInboundParentThread(db, parentThreadId) ||
      pumpingThreads.has(parentThreadId) ||
      hasActiveParentTurnForThread(parentThreadId)
    ) {
      return;
    }
    pumpingThreads.add(parentThreadId);
    let repump = false;
    try {
      while (!isDisposed() && !hasActiveParentTurnForThread(parentThreadId)) {
        const queue = queues.get(parentThreadId);
        if (!queue || queue.length === 0) break;

        const question = readThreadQuestionById(db, queue[0]!);
        if (!question || question.status !== "pending") {
          queue.shift();
          if (queue.length === 0) queues.delete(parentThreadId);
          continue;
        }

        const parentThread = readThreadById(db, parentThreadId);
        if (!parentThread) {
          failQueuedQuestions(parentThreadId, `Parent thread "${parentThreadId}" was not found.`);
          break;
        }
        if (hasRunningTurnOnThread(db, parentThreadId)) break;

        const outcome = await dispatchQueuedQuestion(parentThreadId, question);
        if (outcome !== "settled") break;
      }
    } finally {
      pumpingThreads.delete(parentThreadId);
      const remaining = queues.get(parentThreadId);
      const parentThread =
        !isDisposed() && remaining && remaining.length > 0
          ? readThreadById(db, parentThreadId)
          : null;
      if (
        parentThread &&
        !hasActiveParentTurnForThread(parentThreadId) &&
        !hasRunningTurnOnThread(db, parentThreadId)
      ) {
        repump = true;
      }
    }
    if (repump) retryPump(parentThreadId);
  };

  // The parent can stay busy after its turn row settles, so a retry waits instead of spinning.
  const retryPump = (parentThreadId: ThreadId) => {
    if (pendingRetries.has(parentThreadId)) return;
    pendingRetries.add(parentThreadId);
    setTimeout(() => {
      pendingRetries.delete(parentThreadId);
      triggerPump(parentThreadId);
    }, BUSY_PARENT_RETRY_MS);
  };

  const triggerPump = (parentThreadId: ThreadId) => {
    void pumpThreadQueue(parentThreadId).catch(() => undefined);
  };

  return { triggerPump };
};
