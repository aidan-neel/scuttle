import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Exit from "effect/Exit";
import { omitUndefined } from "@scuttle/shared/object";
import * as Sqlite from "../persistence/Sqlite.ts";
import { CloudProjectsService } from "../cloud/CloudProjectsService.ts";
import { ModelStackSyncService } from "../cloud/ModelStackSyncService.ts";
import { appendAssistantAttachment } from "../services/assistantAttachments.ts";
import * as AgentService from "../services/AgentService.ts";
import { authorAgent } from "../services/agent/agentAuthoring.ts";
import { makeRemoteAgentCreator } from "../services/agent/agentRemoteCreate.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import * as AttachmentService from "../services/AttachmentService.ts";
import * as DesignCanvasService from "../services/DesignCanvasService.ts";
import { DeviceService } from "../services/device/DeviceService.ts";
import * as EventBus from "../services/EventBus.ts";
import * as ModelPerformanceService from "../services/ModelPerformanceService.ts";
import * as ModelTierService from "../services/ModelTierService.ts";
import * as PreviewService from "../services/PreviewService.ts";
import * as ProjectService from "../services/ProjectService.ts";
import { SelfDevelopmentService } from "../services/SelfDevelopmentService.ts";
import { dispatchSelfDevMcpTool, SELF_DEV_MCP_TOOL_NAMES } from "./selfDevMcpTools.ts";
import * as ProviderService from "../services/ProviderService.ts";
import * as ThreadService from "../services/ThreadService.ts";
import * as ThreadWorktreeService from "../services/ThreadWorktreeService.ts";
import * as UsageLimitService from "../services/UsageLimitService.ts";
import { readThreadById } from "../services/threadStore.ts";
import * as VisualizationStore from "../services/VisualizationStore.ts";
import * as WorktreeService from "../services/WorktreeService.ts";
import { isOwnedWorktree, threadsUsingWorktree } from "../services/worktree/worktreeSettings.ts";
import {
  AGENT_RESOURCE_MCP_TOOL_NAMES,
  dispatchAgentResourceMcpTool,
} from "./agentResourceMcpTools.ts";
import { AGENT_CREATE_TOOL, decodeAgentProfile } from "./agentCreateMcpTool.ts";
import { makeBotMessaging } from "../services/botMessaging.ts";
import {
  AGENT_ORCHESTRATION_MCP_TOOL_NAMES,
  dispatchAgentOrchestration,
} from "./agentOrchestrationMcpTools.ts";
import { makeAntigravityGuard } from "./antigravityGuard.ts";
import { buildCapabilitiesProviders, listHiddenProviders } from "./capabilitiesView.ts";
import { makeDelegationMcpHandlers } from "./delegationMcpDeps.ts";
import { DELEGATION_MCP_TOOL_NAMES, dispatchDelegationMcpTool } from "./delegationMcpTools.ts";
import {
  describeThreadOwner,
  findDel,
  listDelegatedWorktrees,
  withTaskIdentity,
} from "./delegationRows.ts";
import { mapProviderKindLabel } from "./designCommentTools.ts";
import { DESIGN_MCP_TOOL_NAMES, dispatchDesignMcpTool } from "./designMcpTools.ts";
import { DEVICE_MCP_TOOL_NAMES, dispatchDeviceMcpTool } from "./deviceMcpTools.ts";
import { buildDevServerMcpExtension } from "./devServerMcpWiring.ts";
import { manageModelStack } from "../services/agent/modelStackEditing.ts";
import { MODEL_STACK_TOOLS, decodeStackRequest } from "./modelStackMcpTools.ts";
import { describeRoleModels } from "./delegationModels.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { type McpExtension, readRunningTurn } from "./mcpExtensions.ts";
import { automationIssueOwner, checkAutomation } from "./automationPolicy.ts";
import { makeRemoteToolRouter } from "./remoteToolRouter.ts";
import { EnvironmentTransport } from "../services/environment/remote/EnvironmentTransport.ts";
import { RemoteEnvironmentClient } from "../services/environment/remote/RemoteEnvironmentClient.ts";
import { environmentResolver } from "../services/environment/EnvironmentDirectory.ts";
import { makeStartWorkerOnce } from "./startWorkerOnce.ts";
import { makeMcpReadCache } from "./mcpReadCache.ts";
import { buildAutomationMcpExtensions } from "./automationMcpWiring.ts";
import { buildThreadMcpWiring } from "./threadMcpWiring.ts";
import { dispatchMediaMcpTool, MEDIA_MCP_TOOL_NAMES } from "./mediaMcpTools.ts";
import { dispatchSpeechMcpTool, SPEECH_MCP_TOOL_NAMES } from "./speechMcpTools.ts";
import { dispatchPeerMcpTool, PEER_MCP_TOOL_NAMES } from "./peerMcpTools.ts";
import {
  dispatchGlobalContextMcpTool,
  GLOBAL_CONTEXT_MCP_TOOL_NAMES,
} from "./globalContextMcpTools.ts";
import { dispatchPreviewMcpTool, PREVIEW_MCP_TOOL_NAMES } from "./previewMcpTools.ts";
import { dispatchProjectMcpTool, PROJECT_MCP_TOOL_NAMES } from "./projectMcpTools.ts";
import { dispatchScratchpadMcpTool, SCRATCHPAD_MCP_TOOL_NAMES } from "./scratchpadMcpTools.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import { dispatchWorktreeMcpTool, WORKTREE_MCP_TOOL_NAMES } from "./worktreeMcpTools.ts";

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
    designSvc,
    worktrees,
    threadWorktrees,
    attachments,
    devices,
    modelTiers,
    usageLimits,
    projects,
    cloudProjects,
  ] = yield* Effect.all([
    Sqlite.SqliteDatabase,
    EventBus.EventBus,
    ModelPerformanceService.ModelPerformanceService,
    ProviderService.ProviderService,
    ThreadService.ThreadService,
    AgentService.AgentService,
    PreviewService.PreviewService,
    DesignCanvasService.DesignCanvasService,
    WorktreeService.WorktreeService,
    ThreadWorktreeService.ThreadWorktreeService,
    AttachmentService.AttachmentService,
    DeviceService,
    ModelTierService.ModelTierService,
    UsageLimitService.UsageLimitService,
    ProjectService.ProjectService,
    CloudProjectsService,
  ]);
  const routeRemote = yield* makeRemoteToolRouter;
  const { selfId } = yield* EnvironmentTransport;
  const remoteClient = yield* RemoteEnvironmentClient;
  const resolveEnvironment = yield* environmentResolver;
  const remoteAgents = makeRemoteAgentCreator({ db, client: remoteClient, resolveEnvironment });
  const startWorkerOnce = makeStartWorkerOnce(db, () => run(selfId()));
  const threadWiring = yield* buildThreadMcpWiring;
  const automationExtensions = yield* buildAutomationMcpExtensions;
  const devServerExtension = yield* buildDevServerMcpExtension(db);
  const selfDev = yield* SelfDevelopmentService;

  const attachToRunningTurn = async (threadId: string, attachment: C.AssistantAttachment) => {
    const running = readRunningTurn(db, threadId);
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
    const turn = vizId ? null : readRunningTurn(db, threadId);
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

  const { delegateTask, delegateSeats, getTaskStatus, approveTask } = makeDelegationMcpHandlers({
    db,
    projects,
    perfSvc,
    provSvc,
    threadSvc,
    agentSvc,
    worktrees,
    modelTiers,
    usageLimits,
  });

  const modelStackSync = yield* Effect.serviceOption(ModelStackSyncService);
  const authoring = Semaphore.makeUnsafe(1);
  const messaging = yield* makeBotMessaging;
  const extensions: ReadonlyArray<McpExtension> = [
    [
      AGENT_ORCHESTRATION_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchAgentOrchestration(name, args, session, {
          db,
          agentSvc,
          messaging,
          guard: makeAntigravityGuard(db, session),
        }),
    ],
    [
      [AGENT_CREATE_TOOL.name],
      (_name, args, session) =>
        run(
          authoring.withPermit(
            authorAgent(
              db,
              agentSvc,
              provSvc,
              projects,
              session,
              decodeAgentProfile(args),
              remoteAgents,
            ),
          ),
        ),
    ],
    [
      MODEL_STACK_TOOLS.map((tool) => tool.name),
      (name, args, session) =>
        run(
          manageModelStack(
            db,
            modelTiers,
            provSvc,
            session,
            decodeStackRequest(name, args),
            modelStackSync._tag === "Some" ? modelStackSync.value.pushGlobal : undefined,
          ),
        ),
    ],
    ...threadWiring.extensions,
    ...automationExtensions,
    devServerExtension,
    [
      SELF_DEV_MCP_TOOL_NAMES,
      (name, args, session) => dispatchSelfDevMcpTool(name, args, session, selfDev),
    ],
    [
      PROJECT_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchProjectMcpTool(name, args, session, {
          createProject: (input) => run(projects.create(input)),
          addGitProject: (input) => run(cloudProjects.add(input)),
          listProjects: () => run(projects.list()),
        }),
    ],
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
      SPEECH_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchSpeechMcpTool(name, args, session, {
          sendToUser: (threadId, message) =>
            run(threadSvc.sendToUser(Ids.ThreadId.make(threadId), message)),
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
          approve: (delegationId, approvalId, decision, reason) =>
            approveTask(session.threadId, {
              delegationId,
              approvalId,
              decision,
              ...(reason === undefined ? {} : { reason }),
            }),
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
          automationIssueOwner(db, session.threadId, name, args.issue) ??
            session.agentId ??
            readAgentIdForThread(db, session.threadId),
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
      GLOBAL_CONTEXT_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchGlobalContextMcpTool(name, args, {
          db,
          eventBus,
          agentId: session.agentId ?? readAgentIdForThread(db, session.threadId),
        }),
    ],
    [DEVICE_MCP_TOOL_NAMES, (name, args) => dispatchDeviceMcpTool(name, args, devices)],
    [
      DESIGN_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchDesignMcpTool(name, args, session, designSvc, {
          resolveActorLabel: (caller) => resolveDesignActorLabel(db, caller),
        }),
    ],
  ];
  const extensionByTool = new Map(
    extensions.flatMap(([names, dispatch]) => names.map((name) => [name, dispatch] as const)),
  );

  return {
    checkAutomation: (threadId, name, args) => checkAutomation(db, threadId, name, args),
    readCache: makeMcpReadCache(db),
    startWorkerOnce,
    routeRemote: (name, args, session) => run(routeRemote(name, args, session)),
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
    ...threadWiring.handlers,
    askUser: (session, input, options) =>
      run(threadSvc.askUser(Ids.ThreadId.make(session.threadId), input, options)),
    dispatchExtension: async (name, args, session) => {
      const dispatch = extensionByTool.get(name);
      if (!dispatch) return { handled: false };
      return { handled: true, result: await dispatch(name, args, session) };
    },
  } satisfies ScuttleMcpDeps;
});
