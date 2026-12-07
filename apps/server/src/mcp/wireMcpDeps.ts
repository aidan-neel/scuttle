import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { omitUndefined } from "@scuttle/shared/object";
import { CloudSyncService } from "../cloud/CloudSyncService.ts";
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
import * as HtmlPreviewService from "../services/browser/htmlPreview.ts";
import * as DesignCanvasService from "../services/DesignCanvasService.ts";
import * as EventBus from "../services/EventBus.ts";
import * as GitForgeService from "../services/GitForgeService.ts";
import * as GitService from "../services/GitService.ts";
import * as ExternalMcpService from "../services/ExternalMcpService.ts";
import * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import * as PreviewService from "../services/PreviewService.ts";
import * as ProjectService from "../services/ProjectService.ts";
import * as ProviderService from "../services/ProviderService.ts";
import * as PrWatchService from "../services/PrWatchService.ts";
import * as ScheduledTaskService from "../services/ScheduledTaskService.ts";
import * as SecretRequestService from "../services/secrets/SecretRequestService.ts";
import * as ThreadService from "../services/ThreadService.ts";
import * as ThreadTriage from "../services/threadTriage.ts";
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
import { dispatchExternalMcpMcpTool, EXTERNAL_MCP_MCP_TOOL_NAMES } from "./externalMcpMcpTools.ts";
import { dispatchHtmlPreviewMcpTool, HTML_PREVIEW_MCP_TOOL_NAMES } from "./htmlPreviewMcpTools.ts";
import { describeRoleModels } from "./delegationModels.ts";
import { dispatchEnvironmentMcpTool, ENVIRONMENT_MCP_TOOL_NAMES } from "./environmentMcpTools.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { dispatchMediaMcpTool, MEDIA_MCP_TOOL_NAMES } from "./mediaMcpTools.ts";
import { dispatchPeerMcpTool, PEER_MCP_TOOL_NAMES } from "./peerMcpTools.ts";
import { dispatchPreviewMcpTool, PREVIEW_MCP_TOOL_NAMES } from "./previewMcpTools.ts";
import { dispatchPrWatchMcpTool, PR_WATCH_MCP_TOOLS } from "./prWatchMcpTools.ts";
import { dispatchPullRequestMcpTool, PULL_REQUEST_MCP_TOOL_NAMES } from "./pullRequestMcpTools.ts";
import { dispatchScheduleMcpTool, SCHEDULE_MCP_TOOL_NAMES } from "./scheduleMcpTools.ts";
import { dispatchScratchpadMcpTool, SCRATCHPAD_MCP_TOOL_NAMES } from "./scratchpadMcpTools.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import {
  dispatchThreadOrchestrationMcpTool,
  THREAD_ORCHESTRATION_MCP_TOOL_NAMES,
} from "./threadOrchestrationMcpTools.ts";
import type { ThreadOrchestrationDeps } from "./threadOrchestrationHandlers.ts";
import { dispatchSecretMcpTool, SECRET_MCP_TOOL_NAMES } from "./secretMcpTools.ts";
import { buildThreadReadTurns } from "./threadReadView.ts";
import {
  dispatchThreadTriageMcpTool,
  THREAD_TRIAGE_MCP_TOOL_NAMES,
} from "./threadTriageMcpTools.ts";
import { dispatchWorktreeMcpTool, WORKTREE_MCP_TOOL_NAMES } from "./worktreeMcpTools.ts";

type ExtensionDispatch = (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
) => Promise<unknown>;

const resolveDesignActorLabel = (db: Database, session: McpSessionContext): string | undefined => {
  const agentId = session.agentId ?? readAgentIdForThread(db, session.threadId) ?? undefined;
  if (agentId) {
    const agent = readAgentById(db, agentId);
    if (agent?.name) return agent.name;
  }
  if (!session.providerId) return undefined;
  try {
    const row = db
      .query<{ readonly kind: string; readonly name: string }, [string]>(
        "SELECT kind, name FROM provider_configs WHERE id = ? LIMIT 1",
      )
      .get(session.providerId);
    if (row) return mapProviderKindLabel(row.kind) ?? row.name;
  } catch {
    // Minimal test databases may omit provider_configs.
  }
  return undefined;
};

const decodeStoredVizSpec = (specJson: string): C.ScuttleVizSpec => {
  const decoded = C.decodeScuttleVizSpec(JSON.parse(specJson));
  if (Exit.isFailure(decoded)) throw new Error("Stored visualization spec is invalid.");
  return decoded.value;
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
    gitForge,
    triage,
    projects,
    git,
    cloud,
    secrets,
    externalMcp,
    htmlPreviews,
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
    GitForgeService.GitForgeService,
    ThreadTriage.ThreadTriage,
    ProjectService.ProjectService,
    GitService.GitService,
    CloudSyncService,
    SecretRequestService.SecretRequestService,
    ExternalMcpService.ExternalMcpService,
    HtmlPreviewService.HtmlPreviewService,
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

  const saveVisualization = (
    threadId: string,
    spec: C.ScuttleVizSpec,
    vizId?: string,
    title?: string,
  ) => {
    const turn = vizId ? null : runningTurn(threadId);
    return VisualizationStore.upsertVisualization(
      db,
      {
        threadId: Ids.ThreadId.make(threadId),
        spec,
        ...(vizId ? { id: C.VisualizationId.make(vizId) } : {}),
        ...(turn ? { turnId: Ids.TurnId.make(turn.id) } : {}),
        ...omitUndefined({ title }),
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

  const orchestration: ThreadOrchestrationDeps = {
    db,
    threads: threadSvc,
    projects,
    subscribe: eventBus.subscribe,
    currentBranch: (path) => run(git.currentBranch(path)),
  };

  const extensions: ReadonlyArray<readonly [ReadonlyArray<string>, ExtensionDispatch]> = [
    [
      MEDIA_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchMediaMcpTool(name, args, session, {
          threadCwd: (threadId) => {
            const thread = readThreadById(db, threadId);
            if (!thread) throw new Error(`Thread "${threadId}" was not found.`);
            return thread.cwd;
          },
          saveUpload: attachments.saveUpload,
          attachToRunningTurn,
        }),
    ],
    [
      THREAD_ORCHESTRATION_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchThreadOrchestrationMcpTool(name, args, session, orchestration),
    ],
    [
      THREAD_TRIAGE_MCP_TOOL_NAMES,
      (name, args, session) => dispatchThreadTriageMcpTool(name, args, session, triage),
    ],
    [
      ENVIRONMENT_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchEnvironmentMcpTool(name, args, session, {
          listEnvironments: () => run(cloud.listEnvironments()),
          moveThread: (threadId, input) => run(threadSvc.moveEnvironment(threadId, input)),
        }),
    ],
    [
      PEER_MCP_TOOL_NAMES,
      (name, args, session) => dispatchPeerMcpTool(name, args, session, { db, agents: agentSvc }),
    ],
    [
      PREVIEW_MCP_TOOL_NAMES,
      (name, args, session) => dispatchPreviewMcpTool(name, args, session, previewSvc),
    ],
    [
      PR_WATCH_MCP_TOOLS.map((tool) => tool.name),
      (name, args, session) =>
        dispatchPrWatchMcpTool(name, args, session, prWatchSvc, makeAntigravityGuard(db, session)),
    ],
    [
      PULL_REQUEST_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchPullRequestMcpTool(name, args, session, { prs: prWatchSvc, forge: gitForge }),
    ],
    [
      SCHEDULE_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchScheduleMcpTool(
          name,
          args,
          session,
          scheduleSvc,
          makeAntigravityGuard(db, session),
        ),
    ],
    [
      DELEGATION_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchDelegationMcpTool(name, args, {
          guard: makeAntigravityGuard(db, session),
          status: async (delegationId) => getTaskStatus(session, { delegationId }),
          ask: async (input) => {
            const own = findDel(db, undefined, session.threadId);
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
                Ids.ThreadId.make(session.threadId),
                answer,
              ),
            ),
        }),
    ],
    [
      WORKTREE_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchWorktreeMcpTool(name, args, session, {
          guard: makeAntigravityGuard(db, session),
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
    ],
    [
      AGENT_RESOURCE_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchAgentResourceMcpTool(
          name,
          args,
          session.agentId ?? readAgentIdForThread(db, session.threadId),
          agentSvc,
        ),
    ],
    [
      SCRATCHPAD_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchScratchpadMcpTool(
          name,
          args,
          {
            agentId: session.agentId ?? readAgentIdForThread(db, session.threadId),
            threadId: session.threadId,
          },
          agentSvc,
        ),
    ],
    [
      DESIGN_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchDesignMcpTool(name, args, session, designSvc, {
          resolveActorLabel: (caller) => resolveDesignActorLabel(db, caller),
        }),
    ],
    [
      SECRET_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchSecretMcpTool(name, args, session, {
          secrets,
          runningTurnId: (threadId) => runningTurn(threadId)?.id,
        }),
    ],
    [
      EXTERNAL_MCP_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchExternalMcpMcpTool(name, args, session, {
          servers: externalMcp,
          consumeSecret: (ref, projectId) => run(secrets.consume({ ref, projectId })),
        }),
    ],
    [
      HTML_PREVIEW_MCP_TOOL_NAMES,
      (name, args) => dispatchHtmlPreviewMcpTool(name, args, htmlPreviews),
    ],
  ];
  const extensionByTool = new Map(
    extensions.flatMap(([names, dispatch]) => names.map((name) => [name, dispatch] as const)),
  );

  return {
    renderViz: (session, spec) => {
      const saved = saveVisualization(session.threadId, spec);
      return {
        vizId: saved.id,
        title: saved.title,
        mode: saved.spec.mode,
        threadId: saved.threadId,
        createdAt: saved.createdAt,
      };
    },
    updateViz: (session, input) => {
      const row = db
        .query<{ spec_json: string }, [string, string]>(
          "SELECT spec_json FROM thread_visualizations WHERE id = ? AND thread_id = ?",
        )
        .get(input.vizId, session.threadId);
      if (!row) throw new Error(`Visualization "${input.vizId}" was not found.`);

      const spec = input.spec ?? decodeStoredVizSpec(row.spec_json);
      const saved = saveVisualization(session.threadId, spec, input.vizId, input.title);
      return { vizId: saved.id, title: saved.title, updatedAt: saved.updatedAt };
    },
    isPerfTrackingEnabled: () => perfSvc.isTrackingEnabledSync(),
    recordPerf: (_session, input) => {
      const childThreadId =
        input.delegationId && !input.threadId
          ? findDel(db, input.delegationId)?.child_thread_id
          : undefined;
      return run(perfSvc.rateRun(childThreadId ? { ...input, threadId: childThreadId } : input));
    },
    queryPerf: (_session, input) => run(perfSvc.querySummary(input)),
    getCapabilities: async (session, input) => {
      const callerProviderKind = readCallerProviderKind(db, session);
      const snapshots = await run(provSvc.listSnapshots());
      const providers = buildCapabilitiesProviders(snapshots, input, callerProviderKind);
      const hidden = listHiddenProviders(snapshots, input, callerProviderKind);
      const base = {
        providers,
        roleModels: describeRoleModels(db, session),
        ...(hidden.length > 0 ? { unavailableProviders: hidden } : {}),
      };
      if (!perfSvc.isTrackingEnabledSync()) return base;

      const summary = await run(
        perfSvc.querySummary({
          ...(input.category ? { category: input.category } : {}),
          limit: 10,
        }),
      );
      const highlights = summary.summaryLines ?? [];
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
    cancelTask: async (_session, input) => {
      const cancelled = await run(
        agentSvc.cancelDelegationById(Ids.AgentDelegationId.make(input.delegationId), input.reason),
      );
      return { delegationId: cancelled.id, status: cancelled.status };
    },
    listThreads: async (session, input) => {
      const allThreads = await run(threadSvc.list());
      const projectId = input.allProjects ? null : (input.projectId ?? session.projectId);
      const threads = projectId
        ? allThreads.filter((thread) => thread.projectId === projectId)
        : allThreads;
      return {
        projectId,
        threads: threads.slice(0, input.limit ?? 20).map((thread) => {
          const named = withTaskIdentity(db, thread);
          return {
            ...named,
            ...describeThreadOwner(db, thread.id),
            link: formatThreadLink(named.key ?? named.title, thread.id),
          };
        }),
      };
    },
    readThread: async (_session, input) => {
      const detail = await run(threadSvc.getDetail(Ids.ThreadId.make(input.threadId)));
      const delegation = findDel(db, undefined, detail.thread.id);
      const issue = linkedIssueRef(db, delegation?.agent_id, delegation?.issue_id);

      return {
        threadId: detail.thread.id,
        title: delegation?.title ?? detail.thread.title,
        status: detail.thread.status.kind,
        ...(delegation
          ? {
              delegation: {
                delegationId: delegation.id,
                key: delegation.key,
                status: delegation.status,
                ...(issue ? { issue } : {}),
              },
            }
          : {}),
        turns: buildThreadReadTurns({
          turns: detail.turns.slice(-(input.turnLimit ?? (input.compact ? 3 : 10))),
          questions: delegation ? listQuestionsByDelegationId(db, delegation.id) : [],
          compact: input.compact === true,
          includeActivities: input.includeActivities ?? "none",
          finalReport: (turnId) => readTurnFinalReport(db, turnId),
        }),
      };
    },
    askUser: (session, input) => run(threadSvc.askUser(Ids.ThreadId.make(session.threadId), input)),
    dispatchExtension: async (name, args, session) => {
      const dispatch = extensionByTool.get(name);
      if (!dispatch) return { handled: false };
      return { handled: true, result: await dispatch(name, args, session) };
    },
  } satisfies ScuttleMcpDeps;
});
