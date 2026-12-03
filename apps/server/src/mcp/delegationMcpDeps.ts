import type { Database } from "bun:sqlite";
import type * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as AgentService from "../services/AgentService.ts";
import { finalReportTail } from "../services/agent/agentBounceDispatcher.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import { listQuestionsByDelegationId } from "../services/agent/agentWorkStore.ts";
import type * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import type * as ProviderService from "../services/ProviderService.ts";
import type * as ThreadService from "../services/ThreadService.ts";
import {
  compactionTelemetry,
  helperCostWarning,
  helperModelCost,
  readTurnCostDetail,
  roundUsd,
} from "../services/turnCost.ts";
import { readTurnFinalReport } from "../services/turnQueries.ts";
import type * as WorktreeService from "../services/WorktreeService.ts";
import { makeDelegateTaskHandlers } from "./delegateTaskHandlers.ts";
import { findDel, linkedIssueRef, threadLocation } from "./delegationRows.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import { describeTaskBudget, listTaskApprovals } from "./taskBudgetView.ts";
import { blockedOnParentMs, describeRunningRun, describeWorkerActivity } from "./taskProgress.ts";

const APPROVALS_NOTE =
  "The worker is paused on these permission prompts. Only the user can answer them; Scuttle shows them in your thread. Tell the user, or cancel the worker.";

const run = Effect.runPromise;
const FULL_REPORT_LIMIT = 6_000;

const latestParagraph = (text: string | undefined): string | undefined => {
  const paragraphs = (text ?? "").split(/\n{2,}/).map((p) => p.trim());
  return paragraphs.filter((p) => p.length > 0).at(-1);
};

const parseSel = (
  raw?: string,
): { model?: string; providerId?: string; effort?: string; helperModels?: "off" } => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (typeof v !== "object" || v === null) return {};
    const m = Reflect.get(v, "model"),
      p = Reflect.get(v, "providerId"),
      e = Reflect.get(v, "effort"),
      h = Reflect.get(v, "helperModels");
    return {
      ...(typeof m === "string" ? { model: m } : {}),
      ...(typeof p === "string" ? { providerId: p } : {}),
      ...(typeof e === "string" ? { effort: e } : {}),
      ...(h === "off" ? { helperModels: "off" as const } : {}),
    };
  } catch {
    return {};
  }
};

export const makeDelegationMcpHandlers = (deps: {
  readonly db: Database;
  readonly perfSvc: ModelPerformanceService.ModelPerformanceService["Service"];
  readonly provSvc: ProviderService.ProviderService["Service"];
  readonly threadSvc: ThreadService.ThreadService["Service"];
  readonly agentSvc: AgentService.AgentService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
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

  const getTaskStatus: ScuttleMcpDeps["getTaskStatus"] = async (_ctx, input) => {
    const aRow = findDel(db, input.delegationId, input.childThreadId);
    const childId = aRow?.child_thread_id ?? input.childThreadId;
    if (!childId) throw new Error("Delegation or child thread not found.");
    const delId = aRow?.id ?? input.delegationId ?? childId;
    const detail = await run(threadSvc.getDetail(Ids.ThreadId.make(childId))).catch(() => null);
    const turn = detail?.turns.at(-1);
    const workerRunning = detail?.thread.status.kind === "running";
    const r =
      perfSvc.isTrackingEnabledSync() && !workerRunning
        ? await run(
            perfSvc.getRunByTurnOrDelegation({
              ...(aRow ? { delegationId: delId } : {}),
              ...(turn ? { turnId: turn.id } : {}),
              threadId: childId,
            }),
          )
        : null;
    const sel = aRow ? parseSel(aRow.model_selection_json) : detail?.thread.modelSelection;
    const costDetail = r?.turnId ? readTurnCostDetail(db, r.turnId) : undefined;
    const questions = aRow ? listQuestionsByDelegationId(db, aRow.id) : [];
    // The worker's turn stays running while it blocks on a question, so the question wins.
    const question =
      aRow?.status === "waiting_parent"
        ? questions.findLast((q) => q.status === "pending")
        : undefined;
    const status = question
      ? "waiting_parent"
      : workerRunning
        ? "running"
        : (aRow?.status ?? detail?.thread.status.kind ?? "unknown");
    const title = aRow?.title ?? detail?.thread.title;
    const currentActivity = workerRunning
      ? turn
        ? describeWorkerActivity(
            turn.activities,
            questions.findLast((q) => q.status === "answered")?.answeredAt,
          )
        : "Starting the worker's first turn"
      : undefined;
    const finalText = turn
      ? (readTurnFinalReport(db, turn.id) ?? turn.assistantMessage.trim())
      : undefined;
    const progress = workerRunning ? latestParagraph(turn?.assistantMessage) : undefined;
    const summary = workerRunning
      ? (progress ?? null)
      : finalText
        ? finalReportTail(finalText, FULL_REPORT_LIMIT)
        : (aRow?.result_summary ?? (turn?.error?.trim() || undefined));
    const blockedFor = (runTurn: C.ThreadTurn) =>
      blockedOnParentMs(questions, {
        startedAt: runTurn.startedAt,
        endedAt: runTurn.completedAt ?? new Date().toISOString(),
      });
    const measuredTurn = detail?.turns.find((t) => t.id === r?.turnId);
    const helpers = helperModelCost(costDetail, sel?.model);
    const issue = linkedIssueRef(db, aRow?.agent_id, aRow?.issue_id);
    const budget = aRow ? describeTaskBudget(db, aRow.id, childId) : undefined;
    const approvals = listTaskApprovals(db, childId);
    return {
      delegationId: delId,
      childThreadId: childId,
      ...(aRow?.key ? { key: aRow.key } : {}),
      status,
      title,
      link: formatThreadLink(aRow?.key ?? title ?? "Subagent", childId),
      model: sel?.model,
      providerId: sel?.providerId,
      ...(sel?.effort ? { effort: sel.effort } : {}),
      ...(sel?.helperModels ? { helperModels: sel.helperModels } : {}),
      summary,
      ...(summary === null
        ? {
            summaryUnavailableReason:
              "The worker has not written any reply text in this run yet; see currentActivity.",
          }
        : {}),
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
      ...(budget ? { budget } : {}),
      ...(approvals.length > 0
        ? { pendingApprovals: approvals, pendingApprovalsNote: APPROVALS_NOTE }
        : {}),
      ...threadLocation(db, childId),
      telemetry:
        workerRunning && turn
          ? describeRunningRun(turn, blockedFor(turn), Date.now())
          : r
            ? {
                scope: "latestRun",
                turnId: r.turnId,
                tokensPerSecond: r.tokensPerSecond,
                durationMs: r.durationMs,
                ...(measuredTurn
                  ? {
                      blockedOnParentMs: blockedFor(measuredTurn),
                      ...compactionTelemetry(measuredTurn.activities, Date.now()),
                    }
                  : {}),
                costUsd: roundUsd(r.costUsd),
                inputTokens: r.inputTokens,
                outputTokens: r.outputTokens,
                cacheReadTokens: r.cacheReadTokens,
                firstTokenMs: r.firstTokenMs,
                runCount: detail?.turns.length ?? 1,
                totalCostUsd: await totalCostUsd(detail?.turns ?? [], r.costUsd),
                ...costDetail,
                ...helpers,
                ...helperCostWarning(helpers?.helperCostUsd, r.costUsd),
              }
            : undefined,
    };
  };

  return { ...makeDelegateTaskHandlers(deps), getTaskStatus };
};
