import {
  createScuttleApiClient,
  createScuttleGlobalContextApi,
  resolveTargetApiBaseUrl,
  resolveTargetWsUrl,
  type WorkspaceTarget,
  createWsSupervisor,
  type ScuttleApiClient,
  type WsSupervisorHandle,
} from "@scuttle/client-runtime";
import type { ServerPushEvent, Thread, ThreadDetail } from "@scuttle/contracts";
import type { AgentId, ProjectId } from "@scuttle/shared/ids";
import type * as Option from "effect/Option";
import { projectDraftKeys } from "@/components/home/composerDrafts.ts";
import {
  discardComposerDrafts,
  drainImageDiscards,
} from "@/components/home/composerImageDiscards.ts";
import { isPendingThreadId, PENDING_PROJECT_ID } from "@/components/thread/pendingThread.ts";
import { createAgentActions } from "./agentActions.ts";
import { getDesktopBridge } from "./desktopBridge.ts";
import { createDetailLoads } from "./detailLoads.ts";
import { createLiveStore, liveStore as localLive, type LiveStore } from "./liveStore.ts";
import { createProjectActions } from "./projectActions.ts";
import { MODEL_STORAGE_KEY } from "./modelSelection.ts";
import { serverLink } from "./serverLink.ts";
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
  sendTurnWithOptimism,
  updateProviderOptimistic,
} from "./workspaceLoaders.ts";
import { updateSkillSettingsOptimistic } from "./skillSettings.ts";
import {
  type Action,
  createInitialWorkspaceState,
  type WorkspaceState,
} from "./workspaceReducer.ts";
import { optimismFor, withOptimism } from "./optimisticStore.ts";
import { createQueueActions } from "./queueActions.ts";
import { dropIdleThreadDetails } from "./idleThreadDetails.ts";
import { createWorkspaceStore, type WorkspaceStore } from "./workspaceStore.ts";
import { createWorkspaceSync, type WorkspaceSyncController } from "./workspaceSync.ts";
import { LOCAL, scopedKey, targetBaseUrl } from "./workspaceScope.ts";
import type { WorkspaceActions } from "./workspaceTypes.ts";

export interface WorkspaceController {
  readonly target: WorkspaceTarget;
  readonly liveStore: LiveStore;
  readonly api: ScuttleApiClient;
  readonly store: WorkspaceStore;
  readonly actions: WorkspaceActions;
  readonly start: () => () => void;
}

const BRANCH_CACHE_TTL_MS = 30_000;

export const createWorkspaceController = (target: WorkspaceTarget): WorkspaceController => {
  const local = target.kind === "local";
  const liveStore = local ? localLive : createLiveStore();
  let resolvedBaseUrl: string | undefined =
    typeof window !== "undefined" ? getDesktopBridge()?.info?.serverUrl || undefined : undefined;
  let api: ScuttleApiClient = createScuttleApiClient(
    resolveTargetApiBaseUrl(resolvedBaseUrl ?? "", target),
  );
  let globalContextApi = createScuttleGlobalContextApi(
    resolveTargetApiBaseUrl(resolvedBaseUrl ?? "", target),
  );
  let wsSupervisor: WsSupervisorHandle | null = null;
  let syncController: WorkspaceSyncController | null = null;
  let activeGeneration = 0;
  let socketOpened = false;
  let detailsPredateSocket = false;
  const detailLoads = createDetailLoads();
  const branchCacheMeta = new Map<
    string,
    { readonly syncEpoch: number; readonly fetchedAt: number }
  >();
  const store = withOptimism(
    createWorkspaceStore(createInitialWorkspaceState(scopedKey(target, MODEL_STORAGE_KEY))),
  );

  const fetchDecoded = <A>(
    path: string,
    decode: (input: unknown) => Option.Option<A>,
    init?: RequestInit,
  ) => fetchDecodedJson(() => targetBaseUrl(target), path, decode, init);

  const cachedLoader = <T, K extends string = string>(
    getCached: (state: WorkspaceState, key: K) => T | undefined,
    run: (key: K, startEpoch: number) => Promise<T>,
  ) => createCachedLoader(store, getCached, run);

  const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });
  const pushThread = (thread: Thread) => dispatchPush({ kind: "thread.upserted", thread });

  const fetchWorkspace = async (): Promise<boolean> => {
    const fetchGen = activeGeneration;
    try {
      const snapshot = await api.getWorkspace();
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
        globalAgentContext: snapshot.globalAgentContext,
      });
      liveStore.seed(snapshot.live ?? []);
      if (local) drainImageDiscards(api.deleteAttachment);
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

  const dispatchIfCurrent = (startEpoch: number, action: Action) => {
    wsSupervisor?.flush();
    if (store.getState().syncEpoch === startEpoch) store.dispatch(action);
  };

  /** Fetches a detail, then applies the events its snapshot may have been read too early to hold. */
  const loadDetail = async <T>(load: {
    readonly fetch: () => Promise<T>;
    readonly threadOf: (detail: T) => ThreadDetail;
    readonly loaded: (detail: T) => Action;
    readonly startEpoch: number;
  }): Promise<T> => {
    if (!socketOpened) detailsPredateSocket = true;
    const pending = detailLoads.begin();
    try {
      const detail = await load.fetch();
      wsSupervisor?.flush();
      const missed = pending.finish(load.threadOf(detail));
      if (store.getState().syncEpoch !== load.startEpoch) return detail;

      store.dispatch(load.loaded(detail));
      if (missed.length > 0) store.dispatch({ kind: "pushBatch", events: missed });
      reloadRewound(missed);
      return detail;
    } finally {
      pending.abandon();
    }
  };

  const reloadRewound = (events: ReadonlyArray<ServerPushEvent>) => {
    for (const event of events) {
      if (event.kind !== "thread.rewound") continue;
      if (store.getState().threadDetails[event.threadId] === undefined) continue;
      void actions.loadThreadDetail(event.threadId, { force: true }).catch(() => undefined);
    }
  };

  const applyDispatchResult = (
    threadId: string,
    result: Parameters<typeof applySendTurnResult>[3],
  ) => applySendTurnResult(store, dispatchPush, threadId, result);

  const agentActions = createAgentActions(() => api, {
    getIssues: () => store.getState().issues,
    writeAgent: (agentId, patch, run) => {
      const current = store.getState().agents.find((agent) => agent.id === agentId);
      if (current === undefined) return run();
      return optimismFor(store).agents.write(current, patch, run);
    },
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
    ...createThreadActions(() => api, { store, pushThread }, target),
    ...createProjectActions(() => api, store),
    ...createQueueActions(() => api, store, dispatchPush),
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
        if (projectId === PENDING_PROJECT_ID) return [];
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
        isPendingThreadId(threadId)
          ? []
          : s.threadDelegationEpochs[threadId] === s.syncEpoch
            ? (s.threadDelegations[threadId] ?? [])
            : undefined,
      async (threadId, startEpoch) => {
        if (isPendingThreadId(threadId)) return [];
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
    deleteProject: async (projectId) => {
      const drafts = projectDraftKeys(projectId, store.getState());
      await api.deleteProject(projectId);
      discardComposerDrafts(drafts, api.deleteAttachment, undefined, local);
      if (local) drainImageDiscards(api.deleteAttachment);
      branchCacheMeta.delete(projectId);
      dispatchPush({ kind: "project.deleted", projectId });
    },
    listDirectory: (dirPath, options) => api.listDirectory(dirPath, options),
    loadThreadDetail: cachedLoader(
      (s, threadId) =>
        s.threadDetailEpochs[threadId] === s.syncEpoch ? s.threadDetails[threadId] : undefined,
      (threadId, startEpoch) =>
        loadDetail({
          fetch: () => api.getThreadDetail(threadId),
          threadOf: (detail) => detail,
          loaded: (detail) => ({ kind: "threadDetailLoaded", detail, syncEpoch: startEpoch }),
          startEpoch,
        }),
    ),
    loadAgentDetail: cachedLoader(getCachedAgentDetail, (agentId: AgentId, startEpoch) =>
      loadDetail({
        fetch: () => api.getAgentDetail(agentId),
        threadOf: (detail) => detail.primaryThread,
        loaded: (detail) => ({ kind: "agentDetailLoaded", detail, syncEpoch: startEpoch }),
        startEpoch,
      }),
    ),
    createThread: async (input) => {
      const detail = await api.createThread(input);
      if (input.runtime === "worktree") {
        branchCacheMeta.delete(input.projectId);
      }
      wsSupervisor?.flush();
      // Leave the detail epoch unmarked so ThreadPage reconciles any fast WS events that raced ahead.
      store.dispatch({ kind: "threadDetailLoaded", detail, markLoaded: false });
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
    getAgentTokens: (agentId) => api.getAgentTokens(agentId),
    getPerformanceSummary: (query) => api.getPerformanceSummary(query),
    updatePerformanceSettings: (input) => api.updatePerformanceSettings(input),
    rateModelRun: (input) => api.rateModelRun(input),
    deletePerformanceRun: (runId) => api.deletePerformanceRun(runId),
    stopWorkers: (threadId) => api.stopWorkers(threadId),
    compactThread: async (threadId, input) => {
      const result = await api.compactThread(threadId, input);
      pushThread(result.thread);
      return result;
    },
    clearThread: async (threadId) => {
      const result = await api.clearThread(threadId);
      pushThread(result.thread);
      return result;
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
    updateGlobalAgentContext: async (input) => {
      const context = await globalContextApi.updateGlobalAgentContext(input);
      dispatchPush({ kind: "globalAgentContext.updated", context });
      return context;
    },
  };

  const start = (): (() => void) => {
    activeGeneration += 1;
    let active = true;
    let supervisor: WsSupervisorHandle | null = null;
    let sync: WorkspaceSyncController | null = null;
    const notifications = createTurnNotificationTracker(target);
    const stopDroppingDetails = dropIdleThreadDetails(store);

    const dispatchEvents = (events: ReadonlyArray<ServerPushEvent>) => {
      detailLoads.record(events);
      store.dispatch({ kind: "pushBatch", events });
      liveStore.applyEvents(events);
      emitPlatformEvents(events, target);
      const state = store.getState();
      notifications.handleEvents(events, {
        activeThreadId: state.activeThreadId,
        threads: state.threads,
      });
      reloadRewound(events);
    };

    const invalidateDetails = () => store.dispatch({ kind: "wsReconnected" });

    const startSync = (baseUrl: string | undefined) => {
      if (!active) return;
      resolvedBaseUrl = baseUrl;
      const apiBaseUrl = resolveTargetApiBaseUrl(baseUrl ?? "", target);
      api = createScuttleApiClient(apiBaseUrl);
      globalContextApi = createScuttleGlobalContextApi(apiBaseUrl);
      sync = createWorkspaceSync({
        fetchWorkspace,
        onDispatchBatch: dispatchEvents,
        onEventsMissed: invalidateDetails,
      });
      syncController = sync;
      supervisor = createWsSupervisor({
        wsUrl: resolveTargetWsUrl(baseUrl ?? "", target),
        onEvents: (events) => sync?.handleWsEvents(events),
        onOpen: ({ isReconnect }) => {
          if (local) serverLink.opened();
          // Nothing told the page what changed between an earlier fetch and this socket opening.
          if (isReconnect || detailsPredateSocket) invalidateDetails();
          socketOpened = true;
          detailsPredateSocket = false;
          sync?.handleWsOpen({ isReconnect });
        },
        onClose: () => {
          if (local) serverLink.closed();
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
      stopDroppingDetails();
      wsSupervisor = null;
      supervisor?.close();
      socketOpened = false;
      detailsPredateSocket = true;
    };
  };

  return {
    target,
    liveStore,
    get api() {
      return api;
    },
    store,
    actions,
    start,
  };
};

let initial: { controller: WorkspaceController; stop: () => void } | null = null;

// Open the event stream before taking the snapshot, even while the router is mounting.
export function prefetchInitialWorkspace() {
  if (typeof window === "undefined" || initial !== null) return;
  const controller = createWorkspaceController(LOCAL);
  initial = { controller, stop: controller.start() };
}

export const initialWorkspaceController = () =>
  initial?.controller ?? createWorkspaceController(LOCAL);

export function attachLocal(controller: WorkspaceController) {
  if (initial?.controller !== controller) return controller.start();
  const attached = initial;
  initial = null;
  return () => {
    // StrictMode immediately reattaches effects in the same task.
    initial = attached;
    queueMicrotask(() => {
      if (initial !== attached) return;
      initial = null;
      attached.stop();
    });
  };
}
