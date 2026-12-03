import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Sqlite from "../persistence/Sqlite.ts";
import { appendAssistantAttachment } from "../services/assistantAttachments.ts";
import * as AgentService from "../services/AgentService.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import {
  listQuestionsByDelegationId,
  readAgentIdForThread,
} from "../services/agent/agentWorkStore.ts";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import * as AttachmentService from "../services/AttachmentService.ts";
import * as DesignCanvasService from "../services/DesignCanvasService.ts";
import * as EventBus from "../services/EventBus.ts";
import * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import * as PreviewService from "../services/PreviewService.ts";
import * as ProviderService from "../services/ProviderService.ts";
import * as PrWatchService from "../services/PrWatchService.ts";
import * as ScheduledTaskService from "../services/ScheduledTaskService.ts";
import * as ThreadService from "../services/ThreadService.ts";
import * as ThreadWorktreeService from "../services/ThreadWorktreeService.ts";
import { readThreadById } from "../services/threadStore.ts";
import { readTurnFinalReport } from "../services/turnQueries.ts";
import * as VisualizationStore from "../services/VisualizationStore.ts";
import * as WorktreeService from "../services/WorktreeService.ts";
import { isOwnedWorktree, threadsUsingWorktree } from "../services/worktree/worktreeSettings.ts";
import {
  AGENT_RESOURCE_MCP_TOOL_NAMES,
  dispatchAgentResourceMcpTool,
} from "./agentResourceMcpTools.ts";
import { makeAntigravityGuard } from "./antigravityGuard.ts";
import { buildCapabilitiesProviders, listHiddenProviders } from "./capabilitiesView.ts";
import { makeDelegationMcpHandlers } from "./delegationMcpDeps.ts";
import { DELEGATION_MCP_TOOL_NAMES, dispatchDelegationMcpTool } from "./delegationMcpTools.ts";
import {
  describeThreadOwner,
  findDel,
  linkedIssueRef,
  listDelegatedWorktrees,
  withTaskIdentity,
} from "./delegationRows.ts";
import { mapProviderKindLabel } from "./designCommentTools.ts";
import { DESIGN_MCP_TOOL_NAMES, dispatchDesignMcpTool } from "./designMcpTools.ts";
import { describeRoleModels } from "./delegationModels.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { dispatchMediaMcpTool, MEDIA_MCP_TOOL_NAMES } from "./mediaMcpTools.ts";
import { dispatchPeerMcpTool, PEER_MCP_TOOL_NAMES } from "./peerMcpTools.ts";
import { dispatchPreviewMcpTool, PREVIEW_MCP_TOOL_NAMES } from "./previewMcpTools.ts";
import { dispatchPrWatchMcpTool, PR_WATCH_MCP_TOOLS } from "./prWatchMcpTools.ts";
import { dispatchScheduleMcpTool, SCHEDULE_MCP_TOOL_NAMES } from "./scheduleMcpTools.ts";
import { dispatchScratchpadMcpTool, SCRATCHPAD_MCP_TOOL_NAMES } from "./scratchpadMcpTools.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import { buildThreadReadTurns } from "./threadReadView.ts";
import { dispatchWorktreeMcpTool, WORKTREE_MCP_TOOL_NAMES } from "./worktreeMcpTools.ts";

const MEDIA_TOOL_SET = new Set<string>(MEDIA_MCP_TOOL_NAMES);
const PEER_TOOL_SET = new Set(PEER_MCP_TOOL_NAMES);
const PREVIEW_TOOL_SET = new Set<string>(PREVIEW_MCP_TOOL_NAMES);
const PR_WATCH_TOOL_SET = new Set<string>(PR_WATCH_MCP_TOOLS.map((t) => t.name));
const SCHEDULE_TOOL_SET = new Set<string>(SCHEDULE_MCP_TOOL_NAMES);
const DESIGN_TOOL_SET = new Set<string>(DESIGN_MCP_TOOL_NAMES);
const WORKTREE_TOOL_SET = new Set<string>(WORKTREE_MCP_TOOL_NAMES);
const DELEGATION_TOOL_SET = new Set<string>(DELEGATION_MCP_TOOL_NAMES);
const AGENT_RESOURCE_TOOL_SET = new Set<string>(AGENT_RESOURCE_MCP_TOOL_NAMES);

const resolveDesignActorLabel = (db: Database, ctx: McpSessionContext): string | undefined => {
  const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId) ?? undefined;
  if (agentId) {
    const agent = readAgentById(db, agentId);
    if (agent?.name) return agent.name;
  }
  if (!ctx.providerId) return undefined;
  try {
    const row = db
      .query<{ readonly kind: string; readonly name: string }, [string]>(
        "SELECT kind, name FROM provider_configs WHERE id = ? LIMIT 1",
      )
      .get(ctx.providerId);
    if (row) return mapProviderKindLabel(row.kind) ?? row.name;
  } catch {
    // Minimal test databases may omit provider_configs.
  }
  return undefined;
};

const run = Effect.runPromise;

export const buildScuttleMcpDeps = Effect.gen(function* () {
  const [
    { db },
    eventBus,
    perfSvc,
    provSvc,
    threadSvc,
    agentSvc,
    previewSvc,
    prWatchSvc,
    scheduleSvc,
    designSvc,
    worktrees,
    threadWorktrees,
    attachments,
  ] = yield* Effect.all([
    Sqlite.SqliteDatabase,
    EventBus.EventBus,
    ModelPerformanceService.ModelPerformanceService,
    ProviderService.ProviderService,
    ThreadService.ThreadService,
    AgentService.AgentService,
    PreviewService.PreviewService,
    PrWatchService.PrWatchService,
    ScheduledTaskService.ScheduledTaskService,
    DesignCanvasService.DesignCanvasService,
    WorktreeService.WorktreeService,
    ThreadWorktreeService.ThreadWorktreeService,
    AttachmentService.AttachmentService,
  ]);

  const runningTurn = (threadId: string) =>
    db
      .query<{ id: string }, [string]>(
        "SELECT id FROM turns WHERE thread_id = ? AND status = 'running' ORDER BY seq DESC LIMIT 1",
      )
      .get(threadId);

  const attachToRunningTurn = async (threadId: string, attachment: C.AssistantAttachment) => {
    const running = runningTurn(threadId);
    if (!running) return false;
    appendAssistantAttachment(db, running.id, attachment);
    // The thread detail includes text still buffered in memory, which the turn row lacks.
    const { turns } = await run(threadSvc.getDetail(Ids.ThreadId.make(threadId)));
    const turn = turns.find((t) => t.id === running.id);
    if (turn) eventBus.publishSync({ kind: "turn.upserted", turn });
    return true;
  };

  const saveViz = (tid: string, spec: C.ScuttleVizSpec, id?: string, title?: string) => {
    const t = id ? null : runningTurn(tid);
    return VisualizationStore.upsertVisualization(
      db,
      {
        threadId: Ids.ThreadId.make(tid),
        spec,
        ...(id ? { id: C.VisualizationId.make(id) } : {}),
        ...(t ? { turnId: Ids.TurnId.make(t.id) } : {}),
        ...(title !== undefined ? { title } : {}),
      },
      eventBus,
    );
  };

  const localCheckoutThreads = (projectId: string) =>
    db
      .query<{ readonly id: string; readonly title: string }, [string]>(
        "SELECT id, title FROM threads WHERE project_id = ? AND worktree_path IS NULL",
      )
      .all(projectId);

  const { delegateTask, delegateSeats, getTaskStatus } = makeDelegationMcpHandlers({
    db,
    perfSvc,
    provSvc,
    threadSvc,
    agentSvc,
    worktrees,
  });

  return {
    renderViz: (ctx, spec) => {
      const v = saveViz(ctx.threadId, spec);
      return {
        vizId: v.id,
        title: v.title,
        mode: v.spec.mode,
        threadId: v.threadId,
        createdAt: v.createdAt,
      };
    },
    updateViz: (ctx, input) => {
      const row = db
        .query<{ spec_json: string }, [string, string]>(
          "SELECT spec_json FROM thread_visualizations WHERE id = ? AND thread_id = ?",
        )
        .get(input.vizId, ctx.threadId);
      if (!row) throw new Error(`Visualization "${input.vizId}" was not found.`);
      let spec = input.spec;
      if (!spec) {
        const dec = C.decodeScuttleVizSpec(JSON.parse(row.spec_json));
        if (Exit.isFailure(dec)) throw new Error("Stored visualization spec is invalid.");
        spec = dec.value;
      }
      const v = saveViz(ctx.threadId, spec, input.vizId, input.title);
      return { vizId: v.id, title: v.title, updatedAt: v.updatedAt };
    },
    isPerfTrackingEnabled: () => perfSvc.isTrackingEnabledSync(),
    recordPerf: (_ctx, input) => {
      const c =
        input.delegationId && !input.threadId
          ? findDel(db, input.delegationId)?.child_thread_id
          : undefined;
      return run(perfSvc.rateRun(c ? { ...input, threadId: c } : input));
    },
    queryPerf: (_ctx, input) => run(perfSvc.querySummary(input)),
    getCapabilities: async (ctx, input) => {
      const callerProviderKind = readCallerProviderKind(db, ctx);
      const snapshots = await run(provSvc.listSnapshots());
      const providers = buildCapabilitiesProviders(snapshots, input, callerProviderKind);
      const hidden = listHiddenProviders(snapshots, input, callerProviderKind);
      const base = {
        providers,
        roleModels: describeRoleModels(db, ctx),
        ...(hidden.length > 0 ? { unavailableProviders: hidden } : {}),
      };
      if (!perfSvc.isTrackingEnabledSync()) return base;
      const sum = await run(
        perfSvc.querySummary({
          ...(input.category ? { category: input.category } : {}),
          limit: 10,
        }),
      );
      const highlights = sum.summaryLines ?? [];
      return {
        ...base,
        performanceHighlights: highlights,
        ...(highlights.length > 0
          ? {}
          : {
              performanceHighlightsNote: `No measured runs${input.category ? ` in category "${input.category}"` : ""} yet. Rate finished tasks with scuttle_perf_record.`,
            }),
      };
    },
    delegateTask,
    delegateSeats,
    getTaskStatus,
    cancelTask: async (_ctx, input) => {
      const c = await run(
        agentSvc.cancelDelegationById(Ids.AgentDelegationId.make(input.delegationId), input.reason),
      );
      return { delegationId: c.id, status: c.status };
    },
    listThreads: async (ctx, input) => {
      const all = await run(threadSvc.list());
      const pid = input.allProjects ? null : (input.projectId ?? ctx.projectId);
      return {
        projectId: pid,
        threads: (pid ? all.filter((t) => t.projectId === pid) : all)
          .slice(0, input.limit ?? 20)
          .map((t) => {
            const named = withTaskIdentity(db, t);
            return {
              ...named,
              ...describeThreadOwner(db, t.id),
              link: formatThreadLink(named.key ?? named.title, t.id),
            };
          }),
      };
    },
    readThread: async (_ctx, input) => {
      const d = await run(threadSvc.getDetail(Ids.ThreadId.make(input.threadId)));
      const del = findDel(db, undefined, d.thread.id);
      const issue = linkedIssueRef(db, del?.agent_id, del?.issue_id);
      return {
        threadId: d.thread.id,
        title: del?.title ?? d.thread.title,
        status: d.thread.status.kind,
        ...(del
          ? {
              delegation: {
                delegationId: del.id,
                key: del.key,
                status: del.status,
                ...(issue ? { issue } : {}),
              },
            }
          : {}),
        turns: buildThreadReadTurns({
          turns: d.turns.slice(-(input.turnLimit ?? (input.compact ? 3 : 10))),
          questions: del ? listQuestionsByDelegationId(db, del.id) : [],
          compact: input.compact === true,
          includeActivities: input.includeActivities ?? "none",
          finalReport: (turnId) => readTurnFinalReport(db, turnId),
        }),
      };
    },
    askUser: (ctx, input) => run(threadSvc.askUser(Ids.ThreadId.make(ctx.threadId), input)),
    dispatchExtension: async (name, args, ctx) => {
      const guard = makeAntigravityGuard(db, ctx);
      if (MEDIA_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchMediaMcpTool(name, args, ctx, {
            threadCwd: (threadId) => {
              const thread = readThreadById(db, threadId);
              if (!thread) throw new Error(`Thread "${threadId}" was not found.`);
              return thread.cwd;
            },
            saveUpload: attachments.saveUpload,
            attachToRunningTurn,
          }),
        };
      }
      if (PEER_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchPeerMcpTool(name, args, ctx, { db, agents: agentSvc }),
        };
      }
      if (PREVIEW_TOOL_SET.has(name)) {
        return { handled: true, result: await dispatchPreviewMcpTool(name, args, ctx, previewSvc) };
      }
      if (PR_WATCH_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchPrWatchMcpTool(name, args, ctx, prWatchSvc, guard),
        };
      }
      if (SCHEDULE_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchScheduleMcpTool(name, args, ctx, scheduleSvc, guard),
        };
      }
      if (DELEGATION_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchDelegationMcpTool(name, args, {
            guard,
            status: async (delegationId) => getTaskStatus(ctx, { delegationId }),
            ask: async (input) => {
              const own = findDel(db, undefined, ctx.threadId);
              if (!own) throw new Error("Only a delegated worker thread has a parent to ask.");
              return await run(
                agentSvc.askParentByDelegation(Ids.AgentDelegationId.make(own.id), input),
              );
            },
            message: (delegationId, message) =>
              run(agentSvc.messageDelegation(Ids.AgentDelegationId.make(delegationId), message)),
            steer: (delegationId, message) =>
              run(agentSvc.steerDelegation(Ids.AgentDelegationId.make(delegationId), message)),
            answer: (delegationId, answer) =>
              run(
                agentSvc.answerDelegationQuestion(
                  Ids.AgentDelegationId.make(delegationId),
                  Ids.ThreadId.make(ctx.threadId),
                  answer,
                ),
              ),
          }),
        };
      }
      if (WORKTREE_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchWorktreeMcpTool(name, args, ctx, {
            guard,
            worktrees,
            threadWorktrees,
            usage: (projectId, path, isMain) => ({
              managed: isOwnedWorktree(db, path),
              threads: (isMain
                ? localCheckoutThreads(projectId)
                : threadsUsingWorktree(db, path)
              ).map((t) => withTaskIdentity(db, t)),
            }),
            delegatedBy: (threadId) => listDelegatedWorktrees(db, threadId),
            describeThread: (threadId) => describeThreadOwner(db, threadId),
          }),
        };
      }
      if (AGENT_RESOURCE_TOOL_SET.has(name)) {
        const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId);
        return {
          handled: true,
          result: await dispatchAgentResourceMcpTool(name, args, agentId, agentSvc),
        };
      }
      if (SCRATCHPAD_MCP_TOOL_NAMES.has(name)) {
        const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId);
        return {
          handled: true,
          result: await dispatchScratchpadMcpTool(
            name,
            args,
            { agentId, threadId: ctx.threadId },
            agentSvc,
          ),
        };
      }
      if (DESIGN_TOOL_SET.has(name)) {
        return {
          handled: true,
          result: await dispatchDesignMcpTool(name, args, ctx, designSvc, {
            resolveActorLabel: (c) => resolveDesignActorLabel(db, c),
          }),
        };
      }
      return { handled: false };
    },
  } satisfies ScuttleMcpDeps;
});
