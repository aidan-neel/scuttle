import * as NodeFS from "node:fs";
import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { describeSetupFailure } from "../services/worktree/gitWorktree.ts";
import type * as AgentService from "../services/AgentService.ts";
import { finalReportTail } from "../services/agent/agentBounceDispatcher.ts";
import { readIssueById, readIssueByKey } from "../services/agent/agentIssueStore.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import { readAgentByPrimaryThreadId } from "../services/agent/agentStore.ts";
import {
  formatDelegationLink,
  listDelegations,
  listQuestionsByDelegationId,
  readAgentIdForThread,
} from "../services/agent/agentWorkStore.ts";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import type * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import type * as ProviderService from "../services/ProviderService.ts";
import type * as ThreadService from "../services/ThreadService.ts";
import { readThreadById } from "../services/threadStore.ts";
import {
  helperCostWarning,
  helperModelCost,
  readTurnCostDetail,
  roundUsd,
} from "../services/turnCost.ts";
import { readTurnFinalReport } from "../services/turnQueries.ts";
import type * as WorktreeService from "../services/WorktreeService.ts";
import {
  pathsMissingFromWorktree,
  unseenChanges,
  uncommittedWorkWarnings,
} from "./delegationBriefPaths.ts";
import type { DelegationWarning } from "./delegationMcpTypes.ts";
import { fallthroughWarning, pickModel } from "./delegationModels.ts";
import { unknownIssueMessage } from "./issueRefs.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import { blockedOnParentMs, describeRunningRun, describeWorkerActivity } from "./taskProgress.ts";
import type { DelegatedWorktree } from "./worktreeMcpTools.ts";

type DelRow = {
  id: string;
  agent_id: string | null;
  child_thread_id: string;
  key: string | null;
  title: string;
  status: string;
  model_selection_json: string;
  result_summary: string | null;
  issue_id: string | null;
};
const run = Effect.runPromise;
const FULL_REPORT_LIMIT = 6_000;
const DEL_SQL =
  "SELECT id, agent_id, child_thread_id, key, title, status, model_selection_json, result_summary, issue_id FROM agent_delegations";

export const findDel = (db: Database, delId?: string, childId?: string) =>
  delId
    ? db.query<DelRow, [string]>(`${DEL_SQL} WHERE id = ? LIMIT 1`).get(delId)
    : childId
      ? db
          .query<DelRow, [string]>(
            `${DEL_SQL} WHERE child_thread_id = ? ORDER BY created_at DESC LIMIT 1`,
          )
          .get(childId)
      : null;

export const linkedIssueRef = (db: Database, agentId?: string | null, issueId?: string | null) => {
  const issue = agentId && issueId ? readIssueById(db, agentId, issueId) : null;
  if (!issue) return undefined;
  const { assignee } = issue;
  return {
    key: issue.key,
    state: issue.state,
    assignee:
      assignee.kind !== "agent"
        ? assignee.kind
        : assignee.agentId === agentId
          ? ("self" as const)
          : ("agent" as const),
    link: issue.link ?? issue.key,
  };
};

export const listDelegatedWorktrees = (db: Database, parentThreadId: string) =>
  db
    .query<DelegatedWorktree, [string]>(
      `SELECT d.id AS delegationId, d.key, d.title, d.status, t.worktree_path AS worktreePath, t.branch
       FROM agent_delegations d JOIN threads t ON t.id = d.child_thread_id
       WHERE d.parent_thread_id = ? AND t.worktree_path IS NOT NULL
       ORDER BY d.created_at DESC, d.rowid DESC LIMIT 10`,
    )
    .all(parentThreadId);

export const withTaskIdentity = <T extends { readonly id: string; readonly title: string }>(
  db: Database,
  thread: T,
): T & { readonly key?: string } => {
  const del = findDel(db, undefined, thread.id);
  if (!del) return thread;
  const issue = linkedIssueRef(db, del.agent_id, del.issue_id);
  return {
    ...thread,
    title: del.title,
    ...(del.key ? { key: del.key } : {}),
    ...(issue ? { issueKey: issue.key } : {}),
  };
};

export const describeThreadOwner = (db: Database, threadId: string) => {
  const agentId = readAgentIdForThread(db, threadId);
  if (readAgentByPrimaryThreadId(db, threadId)) {
    return { agentId, threadRole: "agent-primary" as const };
  }
  const del = findDel(db, undefined, threadId);
  return del
    ? {
        agentId,
        threadRole: "worker" as const,
        delegationId: del.id,
        delegationStatus: del.status,
      }
    : { agentId, threadRole: "thread" as const };
};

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

const threadLocation = (db: Database, threadId: string) => {
  const thread = readThreadById(db, Ids.ThreadId.make(threadId));
  return thread?.worktreePath !== undefined
    ? { worktreePath: thread.worktreePath, branch: thread.branch }
    : thread
      ? { branch: thread.branch }
      : {};
};

export const makeDelegationMcpHandlers = (deps: {
  readonly db: Database;
  readonly perfSvc: ModelPerformanceService.ModelPerformanceService["Service"];
  readonly provSvc: ProviderService.ProviderService["Service"];
  readonly threadSvc: ThreadService.ThreadService["Service"];
  readonly agentSvc: AgentService.AgentService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
}) => {
  const { db, perfSvc, provSvc, threadSvc, agentSvc, worktrees } = deps;

  const uncommittedWarnings = async (
    parentThreadId: string,
    childThreadId: string,
    brief: string,
    requestedBase: string | undefined,
  ) => {
    const child = readThreadById(db, Ids.ThreadId.make(childThreadId));
    const parent = readThreadById(db, Ids.ThreadId.make(parentThreadId));
    const project = db
      .query<{ readonly path: string; readonly default_branch: string }, [string]>(
        "SELECT path, default_branch FROM projects WHERE id = ?",
      )
      .get(child?.projectId ?? "");
    if (!child?.worktreePath || !project) return [];
    const projectPath = project.path;
    // After a handoff the parent's changes live in its new worktree before its cwd catches up.
    const ownCheckout =
      parent?.runtime === "worktree" &&
      parent.worktreePath &&
      NodeFS.existsSync(parent.worktreePath)
        ? parent.worktreePath
        : (parent?.cwd ?? projectPath);
    const unseen = unseenChanges(
      await run(worktrees.localChanges(ownCheckout)),
      await run(worktrees.localChanges(child.worktreePath)),
    );
    return uncommittedWorkWarnings({
      checkout: ownCheckout,
      unseen,
      base:
        unseen.length > 0
          ? await run(
              worktrees.describeHead(child.worktreePath, requestedBase ?? project.default_branch),
            )
          : undefined,
      missing: pathsMissingFromWorktree({
        brief,
        sources: [...new Set([ownCheckout, projectPath])],
        worktreePath: child.worktreePath,
      }),
    });
  };

  const workerSetupWarnings = (childThreadId: string): ReadonlyArray<DelegationWarning> => {
    const path = readThreadById(db, Ids.ThreadId.make(childThreadId))?.worktreePath;
    const setup = path ? worktrees.setupResult(path) : undefined;
    const failure = setup ? describeSetupFailure(setup) : null;
    return failure === null
      ? []
      : [{ code: "setup_failed", message: `In the worker's worktree: ${failure}` }];
  };

  const resolveIssueId = (agentId: string, ref: string) => {
    const issue =
      readIssueById(db, agentId, ref) ?? readIssueByKey(db, agentId, ref.trim().toUpperCase());
    if (!issue) {
      const workers = listDelegations(db, agentId, Number.MAX_SAFE_INTEGER);
      const linked = workers.flatMap((w) => {
        const linkedIssue = w.issueId ? readIssueById(db, agentId, w.issueId) : null;
        return linkedIssue ? [linkedIssue] : [];
      });
      throw new Error(unknownIssueMessage(ref, workers, linked));
    }
    return issue.id;
  };

  const delegateTask: ScuttleMcpDeps["delegateTask"] = async (ctx, input) => {
    const callerProviderKind = readCallerProviderKind(db, ctx);
    const caller = { callerProviderKind: callerProviderKind ?? null };
    const choice = pickModel(
      db,
      ctx,
      input,
      await run(provSvc.listSnapshots()),
      callerProviderKind,
    );
    const sel = choice.selection;
    const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId) ?? undefined;
    const base = {
      role: input.role ?? "medium",
      kind: input.kind ?? "task",
      title: input.title,
      brief: input.brief,
      ...(input.runtime ? { runtime: input.runtime } : {}),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.headBranch ? { headBranch: input.headBranch } : {}),
      ...(sel ? { modelSelection: sel } : input.effort ? { effort: input.effort } : {}),
      ...(input.helperModels ? { helperModels: input.helperModels } : {}),
    } as const;
    const d = agentId
      ? await run(
          agentSvc.delegateTask(
            Ids.AgentId.make(agentId),
            {
              ...base,
              ...(input.issueId ? { issueId: resolveIssueId(agentId, input.issueId) } : {}),
            },
            caller,
          ),
        )
      : await run(agentSvc.delegateFromThread(Ids.ThreadId.make(ctx.threadId), base, caller));
    const issue = linkedIssueRef(db, d.agentId, d.issueId);
    const warnings: ReadonlyArray<DelegationWarning> = [
      ...(choice.source === "agent-default"
        ? [
            {
              code: "model_fallthrough" as const,
              message: fallthroughWarning(input.role, d.modelSelection),
            },
          ]
        : []),
      ...(await uncommittedWarnings(
        ctx.threadId,
        d.childThreadId,
        input.brief,
        // Without an agent the worker branches from the delegator's own branch.
        input.branch ??
          (agentId ? undefined : readThreadById(db, Ids.ThreadId.make(ctx.threadId))?.branch),
      )),
      ...workerSetupWarnings(d.childThreadId),
      ...(input.helperModels && d.modelSelection.providerKind !== "claude"
        ? [
            {
              code: "helper_models_ignored" as const,
              message: `helperModels only applies to Claude workers; ${d.modelSelection.providerKind} ignores it.`,
            },
          ]
        : []),
    ];
    return {
      delegationId: d.id,
      childThreadId: d.childThreadId,
      ...(d.key !== undefined ? { key: d.key } : {}),
      status: d.status,
      title: d.title,
      link: formatDelegationLink(d),
      providerId: d.modelSelection.providerId,
      model: d.modelSelection.model,
      ...(d.modelSelection.effort ? { effort: d.modelSelection.effort } : {}),
      modelSource: choice.source,
      ...(d.modelSelection.helperModels ? { helperModels: d.modelSelection.helperModels } : {}),
      ...threadLocation(db, d.childThreadId),
      ...(issue ? { issue } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  };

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
                ...(measuredTurn ? { blockedOnParentMs: blockedFor(measuredTurn) } : {}),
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

  return { delegateTask, getTaskStatus };
};
