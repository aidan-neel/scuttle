import { queueDetails } from "../services/agent/workerQueueStore.ts";
import { readWorktreeStart } from "../services/agent/workerWorktreeStore.ts";
import { isHeld } from "../services/agent/workerHold.ts";
import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as AgentService from "../services/AgentService.ts";
import { listResolvedPermissionApprovals } from "../services/approvalOutcomes.ts";
import { findPermissionOption } from "../services/autoApprovalJudge.ts";
import { finalReportTail } from "../services/agent/agentBounceDispatcher.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import {
  listQuestionsByDelegationId,
  readDelegationByDelegationId,
} from "../services/agent/agentWorkStore.ts";
import { describeModelFallback } from "../services/agent/modelFallbackStore.ts";
import type * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import type * as ModelTierService from "../services/ModelTierService.ts";
import type * as ProjectService from "../services/ProjectService.ts";
import type * as ProviderService from "../services/ProviderService.ts";
import { listQueuedTurnsByThread } from "../services/threadQueueStore.ts";
import type * as ThreadService from "../services/ThreadService.ts";
import type * as UsageLimitService from "../services/UsageLimitService.ts";
import {
  compactionTelemetry,
  helperCostWarning,
  helperModelCost,
  readTurnCostDetail,
  roundUsd,
} from "../services/turnCost.ts";
import { readApprovalById, readTurnFinalReport } from "../services/turnQueries.ts";
import type * as WorktreeService from "../services/WorktreeService.ts";
import { makeDelegateTaskHandlers } from "./delegateTaskHandlers.ts";
import { findDel, linkedIssueRef, threadLocation } from "./delegationRows.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import { listTaskApprovals } from "./taskApprovalsView.ts";
import { blockedOnParentMs, describeRunningRun, describeWorkerActivity } from "./taskProgress.ts";

const APPROVALS_NOTE =
  "The worker is paused on these permission prompts. Resolve one with scuttle_task_approve (decision allow or deny) when you are its parent orchestrator; the user can also answer it in Scuttle. Questions use scuttle_task_answer.";

const run = Effect.runPromise;
const FULL_REPORT_LIMIT = 6_000;

const latestParagraph = (text: string | undefined): string | undefined => {
  const paragraphs = (text ?? "").split(/\n{2,}/).map((p) => p.trim());
  return paragraphs.filter((p) => p.length > 0).at(-1);
};

interface StoredModelSelection {
  readonly model?: string | undefined;
  readonly providerId?: string | undefined;
  readonly effort?: string | undefined;
  readonly helperModels?: "off" | undefined;
}

const stringField = (value: object, key: string): string | undefined => {
  const field: unknown = Reflect.get(value, key);
  return typeof field === "string" ? field : undefined;
};

const parseModelSelection = (raw?: string): StoredModelSelection => {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== "object" || parsed === null) return {};
    return {
      model: stringField(parsed, "model"),
      providerId: stringField(parsed, "providerId"),
      effort: stringField(parsed, "effort"),
      helperModels: Reflect.get(parsed, "helperModels") === "off" ? "off" : undefined,
    };
  } catch {
    return {};
  }
};

export const makeDelegationMcpHandlers = (deps: {
  readonly db: Database;
  readonly perfSvc: ModelPerformanceService.ModelPerformanceService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly provSvc: ProviderService.ProviderService["Service"];
  readonly threadSvc: ThreadService.ThreadService["Service"];
  readonly agentSvc: AgentService.AgentService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly modelTiers: ModelTierService.ModelTierService["Service"];
  readonly usageLimits: UsageLimitService.UsageLimitService["Service"];
}) => {
  const { db, perfSvc, threadSvc } = deps;

  const totalCostUsd = async (turns: ReadonlyArray<C.ThreadTurn>, latestRunCost: number) => {
    if (turns.length === 0) return roundUsd(latestRunCost);
    // Providers that report no cost leave the turn empty; the measured run holds the estimate.
    const costs = await Promise.all(
      turns.map(
        async (t) =>
          t.costUsd ??
          (await run(perfSvc.getRunByTurnOrDelegation({ turnId: t.id })))?.costUsd ??
          0,
      ),
    );
    return roundUsd(costs.reduce((sum, cost) => sum + cost, 0));
  };

  const measuredRunTelemetry = async (
    measuredRun: C.ModelPerfRun,
    turns: ReadonlyArray<C.ThreadTurn> | undefined,
    workerModel: string | undefined,
    blockedFor: (runTurn: C.ThreadTurn) => number,
  ) => {
    const costDetail = measuredRun.turnId ? readTurnCostDetail(db, measuredRun.turnId) : undefined;
    const helpers = helperModelCost(costDetail, workerModel);
    const measuredTurn = turns?.find((t) => t.id === measuredRun.turnId);

    return {
      scope: "latestRun" as const,
      turnId: measuredRun.turnId,
      tokensPerSecond: measuredRun.tokensPerSecond,
      durationMs: measuredRun.durationMs,
      ...(measuredTurn
        ? {
            blockedOnParentMs: blockedFor(measuredTurn),
            ...compactionTelemetry(measuredTurn.activities, Date.now()),
          }
        : {}),
      costUsd: roundUsd(measuredRun.costUsd),
      inputTokens: measuredRun.inputTokens,
      outputTokens: measuredRun.outputTokens,
      cacheReadTokens: measuredRun.cacheReadTokens,
      firstTokenMs: measuredRun.firstTokenMs,
      runCount: turns?.length ?? 1,
      totalCostUsd: await totalCostUsd(turns ?? [], measuredRun.costUsd),
      ...costDetail,
      ...helpers,
      ...helperCostWarning(helpers?.helperCostUsd, measuredRun.costUsd),
    };
  };

  const getTaskStatus: ScuttleMcpDeps["getTaskStatus"] = async (_session, input) => {
    const delegation = findDel(db, input.delegationId, input.childThreadId);
    const childThreadId = delegation?.child_thread_id ?? input.childThreadId;
    if (!childThreadId) throw new Error("Delegation or child thread not found.");
    const delegationId = delegation?.id ?? input.delegationId ?? childThreadId;

    const detail = await run(threadSvc.getDetail(Ids.ThreadId.make(childThreadId))).catch(
      () => null,
    );
    const turn = detail?.turns.at(-1);
    const workerRunning = detail?.thread.status.kind === "running";
    const measuredRun =
      perfSvc.isTrackingEnabledSync() && !workerRunning
        ? await run(
            perfSvc.getRunByTurnOrDelegation({
              ...(delegation ? { delegationId } : {}),
              ...(turn ? { turnId: turn.id } : {}),
              threadId: childThreadId,
            }),
          )
        : null;
    const selection = delegation
      ? parseModelSelection(delegation.model_selection_json)
      : detail?.thread.modelSelection;

    const questions = delegation ? listQuestionsByDelegationId(db, delegation.id) : [];
    // The worker's turn stays running while it blocks on a question, so the question wins.
    const question =
      delegation?.status === "waiting_parent"
        ? questions.findLast((q) => q.status === "pending")
        : undefined;
    const status = question
      ? "waiting_parent"
      : workerRunning
        ? "running"
        : (delegation?.status ?? detail?.thread.status.kind ?? "unknown");
    const title = delegation?.title ?? detail?.thread.title;
    const start = delegation ? readWorktreeStart(db, delegation.id) : null;
    const currentActivity =
      start?.kind === "preparing" && status === "running"
        ? "Preparing the worker's worktree"
        : workerRunning
          ? turn
            ? describeWorkerActivity(
                turn.activities,
                questions.findLast((q) => q.status === "answered")?.answeredAt,
              )
            : "Starting the worker's first turn"
          : delegation && isHeld(db, delegation.id)
            ? "Finished. Scuttle is checking its pull request and settles it when CI ends"
            : undefined;
    const finalText = turn
      ? (readTurnFinalReport(db, turn.id) ?? turn.assistantMessage.trim())
      : undefined;
    const progress = workerRunning ? latestParagraph(turn?.assistantMessage) : undefined;
    const summary = workerRunning
      ? (progress ?? null)
      : finalText
        ? finalReportTail(finalText, FULL_REPORT_LIMIT)
        : (delegation?.result_summary ?? (turn?.error?.trim() || undefined));

    const blockedFor = (runTurn: C.ThreadTurn) =>
      blockedOnParentMs(questions, {
        startedAt: runTurn.startedAt,
        endedAt: runTurn.completedAt ?? new Date().toISOString(),
      });
    const telemetry =
      workerRunning && turn
        ? describeRunningRun(turn, blockedFor(turn), Date.now())
        : measuredRun
          ? await measuredRunTelemetry(measuredRun, detail?.turns, selection?.model, blockedFor)
          : undefined;
    const queuedMessages = listQueuedTurnsByThread(db, Ids.ThreadId.make(childThreadId)).length;
    const worker = delegation ? readDelegationByDelegationId(db, delegation.id) : null;
    const moved = worker ? describeModelFallback(worker) : undefined;
    const warnings = [
      ...(start?.kind === "ready" ? start.warnings : []),
      ...(moved ? [{ code: "quota_fallback", message: moved }] : []),
    ];
    const issue = linkedIssueRef(db, delegation?.agent_id, delegation?.issue_id);
    const approvals = listTaskApprovals(db, childThreadId);
    const resolvedApprovals = listResolvedPermissionApprovals(db, childThreadId);
    return {
      delegationId,
      childThreadId,
      ...(delegation?.key ? { key: delegation.key } : {}),
      status,
      ...queueDetails(db, delegationId),
      title,
      link: formatThreadLink(delegation?.key ?? title ?? "Subagent", childThreadId),
      model: selection?.model,
      providerId: selection?.providerId,
      ...omitUndefined({
        effort: selection?.effort || undefined,
        helperModels: selection?.helperModels,
      }),
      ...(warnings.length > 0 ? { warnings } : {}),
      summary,
      ...(summary === null
        ? {
            summaryUnavailableReason:
              "The worker has not written any reply text in this run yet; see currentActivity.",
          }
        : {}),
      ...(queuedMessages > 0 ? { queuedMessages } : {}),
      ...(currentActivity && !question ? { currentActivity } : {}),
      ...(question
        ? {
            question: {
              kind: question.kind,
              question: question.question,
              attempted: question.attempted,
              context: question.context,
              askedAt: question.createdAt,
            },
          }
        : {}),
      ...(detail?.turns[0] ? { startedAt: detail.turns[0].startedAt } : {}),
      ...(turn ? { runStartedAt: turn.startedAt } : {}),
      ...(issue ? { issue } : {}),
      ...(approvals.length > 0
        ? { pendingApprovals: approvals, pendingApprovalsNote: APPROVALS_NOTE }
        : {}),
      ...(resolvedApprovals.length > 0 ? { resolvedApprovals } : {}),
      ...threadLocation(db, childThreadId),
      ...omitUndefined({ contextBreakdown: detail?.thread.lastUsage?.contextBreakdown }),
      telemetry,
    };
  };

  const approveTask = async (
    callerThreadId: string,
    input: {
      readonly delegationId: string;
      readonly approvalId: string;
      readonly decision: "allow" | "deny";
      readonly reason?: string | undefined;
    },
  ): Promise<void> => {
    const delegation = readDelegationByDelegationId(db, input.delegationId);
    if (!delegation) throw new Error(`Delegation "${input.delegationId}" was not found.`);
    if (delegation.parentThreadId !== callerThreadId) {
      const label = delegation.key ?? delegation.id;
      throw new Error(
        `Only the thread that delegated ${label} can approve its permission prompts.`,
      );
    }
    const approval = readApprovalById(db, input.approvalId);
    if (!approval || approval.threadId !== delegation.childThreadId) {
      throw new Error(`Pending approval "${input.approvalId}" was not found on this worker.`);
    }
    if (approval.kind === "question") {
      throw new Error("That approval is a question. Answer questions with scuttle_task_answer.");
    }
    if (approval.status !== "pending") {
      throw new Error("Approval request is no longer active.");
    }
    if (input.decision === "allow" && approval.policy?.layer === "floor") {
      throw new Error(`Only the user can allow this. ${approval.policy.reason}`);
    }
    const option = findPermissionOption(approval.options, input.decision);
    if (!option) throw new Error(`This permission prompt has no ${input.decision} option.`);

    const reason = input.reason?.trim();
    await run(
      threadSvc
        .respondApproval(
          Ids.ThreadId.make(delegation.childThreadId),
          Ids.ApprovalId.make(approval.id),
          {
            optionId: option.id,
            ...(reason ? { customText: reason } : {}),
          },
        )
        .pipe(Effect.mapError((error) => new Error(error.message))),
    );
  };

  return { ...makeDelegateTaskHandlers(deps), getTaskStatus, approveTask };
};
