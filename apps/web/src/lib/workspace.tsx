import {
  createScuttleApiClient,
  createWsSupervisor,
  type ScuttleApiClient,
  type WsSupervisorHandle,
} from "@scuttle/client-runtime";
import type { ServerPushEvent, Thread, ThreadDetail, WorkspaceSnapshot } from "@scuttle/contracts";
import type { AgentId, ProjectId } from "@scuttle/shared/ids";
import type * as Option from "effect/Option";
import {
  createContext,
  type Context,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { projectDraftKeys, threadDraftKey } from "@/components/home/composerDrafts.ts";
import {
  discardComposerDrafts,
  drainImageDiscards,
} from "@/components/home/composerImageDiscards.ts";
import { createAgentActions } from "./agentActions.ts";
import { getDesktopBridge } from "./desktopBridge.ts";
import { liveStore } from "./liveStore.ts";
import { emitPlatformEvents } from "./platformEvents.ts";
import { createThreadActions } from "./threadActions.ts";
import { applyRewindResult } from "./threadDetailReducer.ts";
import { createTurnNotificationTracker } from "./turnNotifications.ts";
import {
  applySendTurnResult,
  createCachedLoader,
  decodeDelegation,
  decodeDelegationLinks,
  decodeThreadDelegations,
  fetchDecodedJson,
  getCachedAgentDetail,
  replaceThreadQueue,
  sendTurnWithOptimism,
  updateProviderOptimistic,
} from "./workspaceLoaders.ts";
import { updateSkillSettingsOptimistic } from "./skillSettings.ts";
import {
  type Action,
  createInitialWorkspaceState,
  type WorkspaceState,
} from "./workspaceReducer.ts";
import { createWorkspaceStore, type WorkspaceStore } from "./workspaceStore.ts";
import { createWorkspaceSync, type WorkspaceSyncController } from "./workspaceSync.ts";
import type { Workspace, WorkspaceActions } from "./workspaceTypes.ts";

export type { WorkspaceState } from "./workspaceReducer.ts";
export type { LoadOptions, Workspace, WorkspaceActions } from "./workspaceTypes.ts";

const WorkspaceStoreContext = createContext<WorkspaceStore | null>(null);
const WorkspaceActionsContext = createContext<WorkspaceActions | null>(null);

interface PendingWorkspacePrefetch {
  readonly baseUrl: string | undefined;
  readonly promise: Promise<WorkspaceSnapshot>;
}

let pendingWorkspacePrefetch: PendingWorkspacePrefetch | null = null;

export function prefetchInitialWorkspace(): void {
  if (typeof window === "undefined" || pendingWorkspacePrefetch !== null) return;
  const bridge = getDesktopBridge();
  let baseUrl: string | undefined;
  if (bridge === null) baseUrl = undefined;
  else if (bridge.info !== undefined) baseUrl = bridge.info.serverUrl || undefined;
  else return;
  const promise = createScuttleApiClient(baseUrl).getWorkspace();
  void promise.catch(() => undefined);
  pendingWorkspacePrefetch = { baseUrl, promise };
}

interface WorkspaceController {
  readonly store: WorkspaceStore;
  readonly actions: WorkspaceActions;
  readonly start: () => () => void;
}

const BRANCH_CACHE_TTL_MS = 30_000;

const createWorkspaceController = (): WorkspaceController => {
  let resolvedBaseUrl: string | undefined =
    typeof window !== "undefined" ? getDesktopBridge()?.info?.serverUrl || undefined : undefined;
  let api: ScuttleApiClient = createScuttleApiClient(resolvedBaseUrl);
  let wsSupervisor: WsSupervisorHandle | null = null;
  let syncController: WorkspaceSyncController | null = null;
  let activeGeneration = 0;
  const branchCacheMeta = new Map<
    string,
    { readonly syncEpoch: number; readonly fetchedAt: number }
  >();
  const store = createWorkspaceStore(createInitialWorkspaceState());

  const resolveBaseUrl = async (): Promise<string> => {
    if (resolvedBaseUrl !== undefined) return resolvedBaseUrl.replace(/\/+$/, "");
    const bridge = typeof window !== "undefined" ? getDesktopBridge() : null;
    if (bridge === null) return "";
    const url = bridge.info?.serverUrl ?? (await bridge.getDesktopInfo()).serverUrl;
    resolvedBaseUrl = url || undefined;
    return url.replace(/\/+$/, "");
  };

  const fetchDecoded = <A,>(
    path: string,
    decode: (input: unknown) => Option.Option<A>,
    init?: RequestInit,
  ) => fetchDecodedJson(resolveBaseUrl, path, decode, init);

  const cachedLoader = <T, K extends string = string>(
    getCached: (state: WorkspaceState, key: K) => T | undefined,
    run: (key: K, startEpoch: number) => Promise<T>,
  ) => createCachedLoader(store, getCached, run);

  const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });
  const pushThread = (thread: Thread) => dispatchPush({ kind: "thread.upserted", thread });

  const fetchWorkspace = async (options?: {
    readonly allowPrefetch?: boolean;
  }): Promise<boolean> => {
    const fetchGen = activeGeneration;
    const prefetch = pendingWorkspacePrefetch;
    pendingWorkspacePrefetch = null;
    try {
      const snapshot = await (options?.allowPrefetch === true &&
      prefetch !== null &&
      prefetch.baseUrl === resolvedBaseUrl
        ? prefetch.promise
        : api.getWorkspace());
      if (activeGeneration !== fetchGen) return false;
      store.dispatch({
        kind: "loaded",
        projects: snapshot.projects,
        threads: snapshot.threads,
        providers: snapshot.providers,
        agents: snapshot.agents,
        issues: snapshot.issues,
        skills: snapshot.skills,
        skillSettings: snapshot.skillSettings,
        modelTiers: snapshot.modelTiers,
      });
      liveStore.seed(snapshot.live ?? []);
      drainImageDiscards(api.deleteAttachment);
      return true;
    } catch (error) {
      if (activeGeneration !== fetchGen) return false;
      store.dispatch({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to load workspace.",
      });
      return false;
    }
  };

  const replaceQueue = (threadId: string, update: Parameters<typeof replaceThreadQueue>[3]) =>
    replaceThreadQueue(store, dispatchPush, threadId, update);

  const dispatchIfCurrent = (startEpoch: number, action: Action) => {
    wsSupervisor?.flush();
    if (store.getState().syncEpoch === startEpoch) store.dispatch(action);
  };

  const applyDispatchResult = (
    threadId: string,
    result: Parameters<typeof applySendTurnResult>[3],
  ) => applySendTurnResult(store, dispatchPush, threadId, result);

  const agentActions = createAgentActions(() => api, {
    getIssues: () => store.getState().issues,
    onEvent: dispatchPush,
    onDetail: (detail) => {
      wsSupervisor?.flush();
      store.dispatch({ kind: "agentDetailLoaded", detail });
    },
    onIssueActivities: (issueId, activities) =>
      store.dispatch({ kind: "issueActivitiesLoaded", issueId, activities }),
  });

  const loadDelegationLinksCached = cachedLoader(
    (s) => (s.delegationLinksEpoch === s.syncEpoch ? s.delegationLinks : undefined),
    async (_key, startEpoch) => {
      const links = await fetchDecoded("/api/delegations", decodeDelegationLinks);
      if (links === null) return store.getState().delegationLinks;
      dispatchIfCurrent(startEpoch, {
        kind: "delegationLinksLoaded",
        links,
        syncEpoch: startEpoch,
      });
      return links;
    },
  );

  const actions: WorkspaceActions = {
    ...agentActions,
    ...createThreadActions(() => api, { store, pushThread }),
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
      (s, projectId: ProjectId) => {
        const meta = branchCacheMeta.get(projectId);
        if (
          meta === undefined ||
          meta.syncEpoch !== s.syncEpoch ||
          Date.now() - meta.fetchedAt >= BRANCH_CACHE_TTL_MS
        ) {
          return undefined;
        }
        return s.branchesByProject[projectId];
      },
      async (projectId, startEpoch) => {
        const branches = await api.listBranches(projectId);
        const current = store.getState();
        if (current.syncEpoch === startEpoch && current.projects.some((p) => p.id === projectId)) {
          branchCacheMeta.set(projectId, { syncEpoch: startEpoch, fetchedAt: Date.now() });
          store.dispatch({ kind: "branchesLoaded", projectId, branches });
        }
        return branches;
      },
    ),
    loadDelegationLinks: (options) => loadDelegationLinksCached("all", options),
    loadThreadDelegations: cachedLoader(
      (s, threadId) =>
        s.threadDelegationEpochs[threadId] === s.syncEpoch
          ? (s.threadDelegations[threadId] ?? [])
          : undefined,
      async (threadId, startEpoch) => {
        const delegations = await fetchDecoded(
          `/api/threads/${encodeURIComponent(threadId)}/delegations`,
          decodeThreadDelegations,
        );
        if (delegations === null) return store.getState().threadDelegations[threadId] ?? [];
        dispatchIfCurrent(startEpoch, {
          kind: "threadDelegationsLoaded",
          threadId,
          delegations,
          syncEpoch: startEpoch,
        });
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
    addProject: async (path, environmentId) => {
      const project = await api.createProject({
        path,
        ...(environmentId === undefined || environmentId === null ? {} : { environmentId }),
      });
      dispatchPush({ kind: "project.upserted", project });
      store.dispatch({ kind: "selectProject", projectId: project.id });
      return project;
    },
    deleteProject: async (projectId) => {
      const drafts = projectDraftKeys(projectId, store.getState());
      await api.deleteProject(projectId);
      discardComposerDrafts(drafts, api.deleteAttachment);
      drainImageDiscards(api.deleteAttachment);
      branchCacheMeta.delete(projectId);
      dispatchPush({ kind: "project.deleted", projectId });
    },
    listDirectory: (dirPath, options) => api.listDirectory(dirPath, options),
    loadThreadDetail: cachedLoader(
      (s, threadId) =>
        s.threadDetailEpochs[threadId] === s.syncEpoch ? s.threadDetails[threadId] : undefined,
      async (threadId, startEpoch) => {
        const detail = await api.getThreadDetail(threadId);
        dispatchIfCurrent(startEpoch, {
          kind: "threadDetailLoaded",
          detail,
          syncEpoch: startEpoch,
        });
        return detail;
      },
    ),
    loadAgentDetail: cachedLoader(getCachedAgentDetail, async (agentId: AgentId, startEpoch) => {
      const detail = await api.getAgentDetail(agentId);
      dispatchIfCurrent(startEpoch, { kind: "agentDetailLoaded", detail, syncEpoch: startEpoch });
      return detail;
    }),
    createThread: async (input) => {
      const detail = await api.createThread(input);
      if (input.runtime === "worktree") {
        branchCacheMeta.delete(input.projectId);
      }
      wsSupervisor?.flush();
      store.dispatch({ kind: "threadDetailLoaded", detail });
      return detail;
    },
    sendTurn: (threadId, input) =>
      sendTurnWithOptimism({
        store,
        threadId,
        input,
        dispatchPush,
        applyResult: applyDispatchResult,
        send: (id, payload) => api.sendTurn(id, payload),
      }),
    rewindThread: async (threadId, input) => {
      const result = await api.rewindThread(threadId, input);
      const existing = store.getState().threadDetails[threadId];
      store.dispatch({
        kind: "threadDetailLoaded",
        detail: applyRewindResult(existing ?? { thread: result.thread, turns: [] }, result),
      });
      return result;
    },
    getRewindPreflight: (threadId, checkpointOrdinal) =>
      api.getRewindPreflight(threadId, checkpointOrdinal),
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
    updatePerformanceSettings: (input) => api.updatePerformanceSettings(input),
    rateModelRun: (input) => api.rateModelRun(input),
    deletePerformanceRun: (runId) => api.deletePerformanceRun(runId),
    interruptTurn: (threadId) => api.interruptTurn(threadId),
    stopWorkers: (threadId) => api.stopWorkers(threadId),
    compactThread: async (threadId, input) => {
      const result = await api.compactThread(threadId, input);
      pushThread(result.thread);
      return result;
    },
    deleteThread: async (threadId, options) => {
      await api.deleteThread(threadId, options);
      discardComposerDrafts([threadDraftKey(threadId)], api.deleteAttachment);
    },
    respondApproval: (threadId, approvalId, input) =>
      api.respondApproval(threadId, approvalId, input),
    refreshProviders: async () => {
      const providers = await api.refreshProviders();
      for (const provider of providers) dispatchPush({ kind: "provider.updated", provider });
      return providers;
    },
    updateProvider: (providerId, patch) =>
      updateProviderOptimistic({
        store,
        providerId,
        patch,
        dispatchPush,
        run: () => api.updateProvider(providerId, patch),
      }),
    getSkillDetail: (id, file) => api.getSkillDetail(id, file),
    updateSkillSettings: (input) =>
      updateSkillSettingsOptimistic({
        store,
        input,
        dispatchPush,
        run: () => api.updateSkillSettings(input),
      }),
    updateModelTiers: async (scope, config) => {
      const modelTiers = await api.updateModelTiers(scope, config);
      dispatchPush({ kind: "modelTiers.updated", modelTiers });
      return modelTiers;
    },
    setModelStackEnabled: async (enabled) => {
      const modelTiers = await api.setModelStackEnabled(enabled);
      dispatchPush({ kind: "modelTiers.updated", modelTiers });
      return modelTiers;
    },
  };

  const start = (): (() => void) => {
    activeGeneration += 1;
    let active = true;
    let supervisor: WsSupervisorHandle | null = null;
    let sync: WorkspaceSyncController | null = null;
    const notifications = createTurnNotificationTracker();

    const dispatchEvents = (events: ReadonlyArray<ServerPushEvent>) => {
      store.dispatch({ kind: "pushBatch", events });
      liveStore.applyEvents(events);
      emitPlatformEvents(events);
      const state = store.getState();
      notifications.handleEvents(events, {
        activeThreadId: state.activeThreadId,
        threads: state.threads,
      });
      for (const event of events) {
        if (event.kind !== "thread.rewound") continue;
        if (state.threadDetails[event.threadId] === undefined) continue;
        void actions.loadThreadDetail(event.threadId, { force: true }).catch(() => undefined);
      }
    };

    const startSync = (baseUrl: string | undefined) => {
      if (!active) return;
      resolvedBaseUrl = baseUrl;
      api = createScuttleApiClient(baseUrl);
      sync = createWorkspaceSync({
        fetchWorkspace,
        onDispatchBatch: dispatchEvents,
        startImmediately:
          pendingWorkspacePrefetch !== null && pendingWorkspacePrefetch.baseUrl === baseUrl,
      });
      syncController = sync;
      supervisor = createWsSupervisor({
        baseUrl,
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
    else if (bridge.info !== undefined) startSync(bridge.info.serverUrl || undefined);
    else void bridge.getDesktopInfo().then((info) => startSync(info.serverUrl || undefined));

    return () => {
      activeGeneration += 1;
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

function useRequiredContext<T>(context: Context<T | null>, hookName: string): T {
  const value = use(context);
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
