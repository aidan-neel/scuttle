import {
  createScuttleApiClient,
  createWsSupervisor,
  type ScuttleApiClient,
  type WsSupervisorHandle,
} from "@scuttle/client-runtime";
import {
  AgentDelegation,
  type AgentDetail,
  DelegationLink,
  type GitBranchInfo,
  type ModelSelection,
  type Project,
  type QueuedTurn,
  type SendTurnResult,
  type ServerPushEvent,
  type Thread,
  type ThreadDetail,
} from "@scuttle/contracts";
import type { AgentId, ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  createContext,
  type Context,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { type AgentActions, createAgentActions } from "./agentActions.ts";
import { getDesktopBridge } from "./desktopBridge.ts";
import { applyRewindResult } from "./threadDetailReducer.ts";
import { createInitialWorkspaceState, type WorkspaceState } from "./workspaceReducer.ts";
import { createWorkspaceStore, type WorkspaceStore } from "./workspaceStore.ts";
import { createWorkspaceSync, type WorkspaceSyncController } from "./workspaceSync.ts";

export type { WorkspaceState } from "./workspaceReducer.ts";

export interface LoadOptions {
  readonly force?: boolean;
}

type ApiPassthroughKeys =
  | "listDirectory"
  | "createThread"
  | "sendTurn"
  | "rewindThread"
  | "editQueuedTurn"
  | "cancelQueuedTurn"
  | "promoteQueuedTurn"
  | "getPerformanceSummary"
  | "rateModelRun"
  | "deletePerformanceRun"
  | "interruptTurn"
  | "compactThread"
  | "updateThread"
  | "deleteThread"
  | "respondApproval"
  | "refreshProviders"
  | "updateProvider"
  | "getSkillDetail"
  | "updateModelTiers";

export interface WorkspaceActions extends AgentActions, Pick<ScuttleApiClient, ApiPassthroughKeys> {
  readonly selectProject: (projectId: ProjectId | null) => void;
  readonly setActiveThread: (threadId: string | null) => void;
  readonly setDefaultModelSelection: (selection: ModelSelection) => void;
  readonly reconcileDefaultModelSelection: () => void;
  readonly refreshWorkspace: () => Promise<void>;
  readonly loadBranches: (
    projectId: ProjectId,
    options?: LoadOptions,
  ) => Promise<ReadonlyArray<GitBranchInfo>>;
  readonly loadDelegationLinks: (options?: LoadOptions) => Promise<ReadonlyArray<DelegationLink>>;
  readonly loadThreadDelegations: (
    threadId: string,
    options?: LoadOptions,
  ) => Promise<ReadonlyArray<AgentDelegation>>;
  readonly cancelThreadDelegation: (delegationId: string) => Promise<AgentDelegation | null>;
  readonly addProject: (path: string, name?: string) => Promise<Project>;
  readonly deleteProject: (projectId: ProjectId) => Promise<void>;
  readonly loadThreadDetail: (threadId: string, options?: LoadOptions) => Promise<ThreadDetail>;
  readonly loadAgentDetail: (agentId: AgentId, options?: LoadOptions) => Promise<AgentDetail>;
  readonly settleThread: (threadId: string, settled: boolean) => Promise<Thread>;
}

export interface Workspace extends WorkspaceState, WorkspaceActions {}

const WorkspaceStoreContext = createContext<WorkspaceStore | null>(null);
const WorkspaceActionsContext = createContext<WorkspaceActions | null>(null);

const decodeDelegationLinks = Schema.decodeUnknownOption(Schema.Array(DelegationLink));
const decodeThreadDelegations = Schema.decodeUnknownOption(Schema.Array(AgentDelegation));
const decodeDelegation = Schema.decodeUnknownOption(AgentDelegation);

const getCachedAgentDetail = (state: WorkspaceState, agentId: string): AgentDetail | undefined => {
  const agent = state.agents.find((candidate) => candidate.id === agentId);
  const work = state.agentWork[agentId];
  const primaryThread = agent ? state.threadDetails[agent.primaryThreadId] : undefined;
  if (
    !agent ||
    !work ||
    !primaryThread ||
    state.agentWorkEpochs[agentId] !== state.syncEpoch ||
    state.threadDetailEpochs[agent.primaryThreadId] !== state.syncEpoch
  ) {
    return undefined;
  }
  return { agent, primaryThread, ...work };
};

interface WorkspaceController {
  readonly store: WorkspaceStore;
  readonly actions: WorkspaceActions;
  readonly start: () => () => void;
}

const createWorkspaceController = (): WorkspaceController => {
  let resolvedBaseUrl: string | undefined =
    typeof window !== "undefined" ? getDesktopBridge()?.info?.serverUrl : undefined;
  let api: ScuttleApiClient = createScuttleApiClient(resolvedBaseUrl);
  let wsSupervisor: WsSupervisorHandle | null = null;
  let syncController: WorkspaceSyncController | null = null;
  const store = createWorkspaceStore(createInitialWorkspaceState());

  const resolveBaseUrl = async (): Promise<string> => {
    if (resolvedBaseUrl !== undefined) return resolvedBaseUrl.replace(/\/+$/, "");
    const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
    if (bridge === null) return "";
    const url = bridge.info?.serverUrl ?? (await bridge.getDesktopInfo()).serverUrl;
    resolvedBaseUrl = url;
    return url.replace(/\/+$/, "");
  };

  async function fetchDecoded<A>(
    path: string,
    decode: (
      input: unknown,
    ) => { readonly _tag: "Some"; readonly value: A } | { readonly _tag: "None" },
    init?: RequestInit,
  ): Promise<A | null> {
    try {
      const base = await resolveBaseUrl();
      const res = await fetch(`${base}${path}`, init);
      if (!res.ok) return null;
      const decoded = decode(await res.json());
      return decoded._tag === "Some" ? decoded.value : null;
    } catch {
      return null;
    }
  }

  function cachedLoader<T, K extends string = string>(
    getCached: (state: WorkspaceState, key: K) => T | undefined,
    run: (key: K) => Promise<T>,
  ) {
    const inFlight = new Map<string, Promise<T>>();
    return (key: K, options?: LoadOptions): Promise<T> => {
      const force = options?.force === true;
      if (!force) {
        const cached = getCached(store.getState(), key);
        if (cached !== undefined) return Promise.resolve(cached);
      }
      const existing = !force ? inFlight.get(key) : undefined;
      if (existing !== undefined) return existing;
      const promise = run(key).finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    };
  }

  const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });
  const pushThread = (thread: Thread) => dispatchPush({ kind: "thread.upserted", thread });

  const fetchWorkspace = async (): Promise<boolean> => {
    try {
      const snapshot = await api.getWorkspace();
      store.dispatch({
        kind: "loaded",
        projects: snapshot.projects,
        threads: snapshot.threads,
        providers: snapshot.providers,
        agents: snapshot.agents,
        issues: snapshot.issues,
        skills: snapshot.skills,
        modelTiers: snapshot.modelTiers,
      });
      return true;
    } catch (error) {
      store.dispatch({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to load workspace.",
      });
      return false;
    }
  };

  const replaceQueue = (
    threadId: string,
    update: (queued: ReadonlyArray<QueuedTurn>) => ReadonlyArray<QueuedTurn>,
  ) => {
    const detail = store.getState().threadDetails[threadId];
    if (detail === undefined) return;
    store.dispatch({
      kind: "push",
      event: {
        kind: "queue.updated",
        threadId: detail.thread.id,
        queuedTurns: update(detail.queuedTurns ?? []),
      },
    });
  };

  const applyDispatchResult = (threadId: string, result: SendTurnResult) => {
    if (result.kind === "queued") {
      const item = result.queuedTurn;
      replaceQueue(threadId, (queued) => [...queued.filter((q) => q.id !== item.id), item]);
      return;
    }
    store.dispatch({ kind: "push", event: { kind: "turn.upserted", turn: result.turn } });
  };

  const agentActions = createAgentActions(() => api, {
    onEvent: (event) => store.dispatch({ kind: "push", event }),
    onDetail: (detail) => {
      wsSupervisor?.flush();
      store.dispatch({ kind: "agentDetailLoaded", detail });
    },
    onIssueActivities: (issueId, activities) =>
      store.dispatch({ kind: "issueActivitiesLoaded", issueId, activities }),
  });

  const loadDelegationLinksCached = cachedLoader(
    (s) => (s.delegationLinksEpoch === s.syncEpoch ? s.delegationLinks : undefined),
    async () => {
      const links = await fetchDecoded("/api/delegations", decodeDelegationLinks);
      if (links === null) return store.getState().delegationLinks;
      store.dispatch({ kind: "delegationLinksLoaded", links });
      return links;
    },
  );

  const actions: WorkspaceActions = {
    ...agentActions,
    selectProject: (projectId) => store.dispatch({ kind: "selectProject", projectId }),
    setActiveThread: (threadId) => store.dispatch({ kind: "setActiveThread", threadId }),
    setDefaultModelSelection: (selection) =>
      store.dispatch({ kind: "setModelSelection", selection }),
    reconcileDefaultModelSelection: () => store.dispatch({ kind: "reconcileModelSelection" }),
    refreshWorkspace: async () => {
      if (syncController) await syncController.refresh();
      else await fetchWorkspace();
    },
    loadBranches: cachedLoader(
      (s, projectId: ProjectId) => s.branchesByProject[projectId],
      async (projectId) => {
        const branches = await api.listBranches(projectId);
        store.dispatch({ kind: "branchesLoaded", projectId, branches });
        return branches;
      },
    ),
    loadDelegationLinks: (options) => loadDelegationLinksCached("all", options),
    loadThreadDelegations: cachedLoader(
      (s, threadId) =>
        s.threadDelegationEpochs[threadId] === s.syncEpoch
          ? (s.threadDelegations[threadId] ?? [])
          : undefined,
      async (threadId) => {
        const delegations = await fetchDecoded(
          `/api/threads/${encodeURIComponent(threadId)}/delegations`,
          decodeThreadDelegations,
        );
        if (delegations === null) return store.getState().threadDelegations[threadId] ?? [];
        store.dispatch({ kind: "threadDelegationsLoaded", threadId, delegations });
        return delegations;
      },
    ),
    cancelThreadDelegation: async (delegationId) => {
      const delegation = await fetchDecoded(
        `/api/delegations/${encodeURIComponent(delegationId)}/cancel`,
        decodeDelegation,
        { method: "POST" },
      );
      if (delegation !== null) dispatchPush({ kind: "agent.delegation.upserted", delegation });
      return delegation;
    },
    addProject: async (path, name) => {
      const project = await api.createProject({
        path,
        ...(name !== undefined && name.trim().length > 0 ? { name } : {}),
      });
      dispatchPush({ kind: "project.upserted", project });
      store.dispatch({ kind: "selectProject", projectId: project.id });
      return project;
    },
    deleteProject: async (projectId) => {
      await api.deleteProject(projectId);
      dispatchPush({ kind: "project.deleted", projectId });
    },
    listDirectory: (dirPath, options) => api.listDirectory(dirPath, options),
    loadThreadDetail: cachedLoader(
      (s, threadId) =>
        s.threadDetailEpochs[threadId] === s.syncEpoch ? s.threadDetails[threadId] : undefined,
      async (threadId) => {
        const detail = await api.getThreadDetail(threadId);
        wsSupervisor?.flush();
        store.dispatch({ kind: "threadDetailLoaded", detail });
        return detail;
      },
    ),
    loadAgentDetail: cachedLoader(getCachedAgentDetail, (agentId: AgentId) =>
      agentActions.loadAgentDetail(agentId),
    ),
    createThread: async (input) => {
      const detail = await api.createThread(input);
      wsSupervisor?.flush();
      store.dispatch({ kind: "threadDetailLoaded", detail });
      return detail;
    },
    sendTurn: async (threadId, input) => {
      const result = await api.sendTurn(threadId, input);
      applyDispatchResult(threadId, result);
      return result;
    },
    rewindThread: async (threadId, input) => {
      const result = await api.rewindThread(threadId, input);
      const existing = store.getState().threadDetails[threadId];
      store.dispatch({
        kind: "threadDetailLoaded",
        detail: applyRewindResult(existing ?? { thread: result.thread, turns: [] }, result),
      });
      return result;
    },
    editQueuedTurn: async (threadId, queuedId, input) => {
      const updated = await api.editQueuedTurn(threadId, queuedId, input);
      replaceQueue(threadId, (queued) => queued.map((q) => (q.id === updated.id ? updated : q)));
      return updated;
    },
    cancelQueuedTurn: async (threadId, queuedId) => {
      await api.cancelQueuedTurn(threadId, queuedId);
      replaceQueue(threadId, (queued) => queued.filter((q) => q.id !== queuedId));
    },
    promoteQueuedTurn: async (threadId, queuedId) => {
      const result = await api.promoteQueuedTurn(threadId, queuedId);
      if (result.kind === "queued") {
        replaceQueue(threadId, (queued) =>
          queued.map((q) => (q.id === result.queuedTurn.id ? result.queuedTurn : q)),
        );
      } else {
        replaceQueue(threadId, (queued) => queued.filter((q) => q.id !== queuedId));
        store.dispatch({ kind: "push", event: { kind: "turn.upserted", turn: result.turn } });
      }
      return result;
    },
    getPerformanceSummary: (query) => api.getPerformanceSummary(query),
    rateModelRun: (input) => api.rateModelRun(input),
    deletePerformanceRun: (runId) => api.deletePerformanceRun(runId),
    interruptTurn: (threadId) => api.interruptTurn(threadId),
    settleThread: async (threadId, settled) => {
      const thread = await api.settleThread(threadId, { settled });
      pushThread(thread);
      return thread;
    },
    compactThread: async (threadId, input) => {
      const result = await api.compactThread(threadId, input);
      pushThread(result.thread);
      return result;
    },
    updateThread: async (threadId, input) => {
      const thread = await api.updateThread(threadId, input);
      pushThread(thread);
      return thread;
    },
    deleteThread: (threadId) => api.deleteThread(threadId),
    respondApproval: (threadId, approvalId, input) =>
      api.respondApproval(threadId, approvalId, input),
    refreshProviders: async () => {
      const providers = await api.refreshProviders();
      for (const provider of providers) dispatchPush({ kind: "provider.updated", provider });
      return providers;
    },
    updateProvider: async (providerId, patch) => {
      const provider = await api.updateProvider(providerId, patch);
      dispatchPush({ kind: "provider.updated", provider });
      return provider;
    },
    getSkillDetail: (id, file) => api.getSkillDetail(id, file),
    updateModelTiers: async (scope, config) => {
      const modelTiers = await api.updateModelTiers(scope, config);
      dispatchPush({ kind: "modelTiers.updated", modelTiers });
      return modelTiers;
    },
  };

  const start = (): (() => void) => {
    let active = true;
    let supervisor: WsSupervisorHandle | null = null;
    let sync: WorkspaceSyncController | null = null;

    const dispatchEvents = (events: ReadonlyArray<ServerPushEvent>) => {
      store.dispatch({ kind: "pushBatch", events });
      for (const event of events) {
        if (event.kind !== "thread.rewound") continue;
        if (store.getState().threadDetails[event.threadId] === undefined) continue;
        void actions.loadThreadDetail(event.threadId, { force: true }).catch(() => undefined);
      }
    };

    const startSync = (baseUrl: string | undefined) => {
      if (!active) return;
      resolvedBaseUrl = baseUrl;
      api = createScuttleApiClient(baseUrl);
      sync = createWorkspaceSync({ fetchWorkspace, onDispatchBatch: dispatchEvents });
      syncController = sync;
      supervisor = createWsSupervisor({
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        onEvents: (events) => sync?.handleWsEvents(events),
        onOpen: ({ isReconnect }) => {
          if (isReconnect) store.dispatch({ kind: "wsReconnected" });
          sync?.handleWsOpen({ isReconnect });
        },
      });
      wsSupervisor = supervisor;
      sync.start();
    };

    const bridge = getDesktopBridge();
    if (bridge === null) startSync(undefined);
    else if (bridge.info?.serverUrl) startSync(bridge.info.serverUrl);
    else void bridge.getDesktopInfo().then((info) => startSync(info.serverUrl));

    return () => {
      active = false;
      syncController = null;
      sync?.dispose();
      wsSupervisor = null;
      supervisor?.close();
    };
  };

  return { store, actions, start };
};

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(createWorkspaceController);
  useEffect(() => controller.start(), [controller]);

  return (
    <WorkspaceStoreContext value={controller.store}>
      <WorkspaceActionsContext value={controller.actions}>{children}</WorkspaceActionsContext>
    </WorkspaceStoreContext>
  );
}

function useRequiredContext<T>(ctx: Context<T | null>, hookName: string): T {
  const value = use(ctx);
  if (value === null) throw new Error(`${hookName} must be called inside <WorkspaceProvider>.`);
  return value;
}

export function useWorkspaceActions(): WorkspaceActions {
  return useRequiredContext(WorkspaceActionsContext, "useWorkspaceActions");
}

export function useWorkspaceSelector<T>(selector: (state: WorkspaceState) => T): T {
  const store = useRequiredContext(WorkspaceStoreContext, "useWorkspaceStore");
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}

export function useThreadDetail(threadId: string): ThreadDetail | undefined {
  return useWorkspaceSelector((state) => state.threadDetails[threadId]);
}

export function useWorkspace(): Workspace {
  const state = useWorkspaceSelector((s) => s);
  const actions = useWorkspaceActions();
  return { ...state, ...actions };
}
