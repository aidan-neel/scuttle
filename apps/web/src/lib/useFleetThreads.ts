import { liveThreadFor, pointerFor } from "./fleetTargetResolve.ts";
import { createContext, use, useSyncExternalStore, useState } from "react";
import { useFleet } from "./fleet.tsx";
import {
  buildEnvironmentHostCounts,
  fleetAgentDirectory,
  buildUnifiedThreads,
  makeCloudHostResolver,
  resolveAgentTarget,
  resolveThreadTarget,
  type FleetState,
  type ResolvedAgent,
  type ResolvedThread,
  type UnifiedAgentInput,
  type UnifiedThreadInput,
  type UnifiedThreadRow,
} from "./fleetSelectors.ts";
import type { WorkspaceController } from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

export type * from "./fleetSelectors.ts";
export {
  agentChoices,
  buildEnvironmentHostCounts,
  buildUnifiedAgents,
  buildUnifiedThreads,
  makeCloudHostResolver,
  resolveAgentTarget,
  resolveThreadTarget,
} from "./fleetSelectors.ts";

type View = "agents" | "threads" | "counts" | "target";

export function selectFleetState(
  state: WorkspaceState,
  view: View,
  threadId: string | undefined,
  previous?: FleetState,
): FleetState {
  const {
    loading,
    error,
    agents,
    threads,
    agentThreadIds,
    delegationLinks,
    agentWork,
    threadDelegations,
  } = state;
  if (previous && previous.loading === loading) {
    if (view === "agents" && agents === previous.agents) return previous;
    if (
      view === "target" &&
      threadId !== undefined &&
      (threads === previous.threads ||
        (liveThreadFor(threads, threadId) === liveThreadFor(previous.threads, threadId) &&
          pointerFor(threads, threadId) === pointerFor(previous.threads, threadId)))
    )
      return previous;
    if (
      (view === "threads" || view === "counts") &&
      (view !== "counts" || agents === previous.agents) &&
      threads === previous.threads &&
      error === previous.error &&
      agentThreadIds === previous.agentThreadIds &&
      delegationLinks === previous.delegationLinks &&
      agentWork === previous.agentWork &&
      threadDelegations === previous.threadDelegations
    )
      return previous;
  }
  return {
    loading,
    error,
    agents,
    threads,
    agentThreadIds,
    delegationLinks,
    agentWork,
    threadDelegations,
  };
}

interface FleetSnapshotStore {
  readonly threadId: string | undefined;
  readonly local: WorkspaceController | null;
  readonly remotes: ReadonlyMap<string, WorkspaceController>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly read: () => readonly FleetState[];
}

function fleetSnapshot(
  local: WorkspaceController | null,
  remotes: ReadonlyMap<string, WorkspaceController>,
  view: View,
  threadId: string | undefined,
): FleetSnapshotStore {
  const controllers = local ? [local, ...remotes.values()] : [...remotes.values()];
  const checkedThreads = controllers.map(({ store }) => store.getState().threads);
  let snapshot = controllers.map(({ store }) => selectFleetState(store.getState(), view, threadId));

  return {
    local,
    remotes,
    threadId,
    subscribe(listener) {
      const unsubscribers = controllers.map(({ store }) => store.subscribe(listener));
      return () => {
        for (const unsubscribe of unsubscribers) unsubscribe();
      };
    },
    read() {
      let next: FleetState[] | undefined;
      for (const [index, controller] of controllers.entries()) {
        const state = controller.store.getState();
        if (
          view === "target" &&
          checkedThreads[index] === state.threads &&
          snapshot[index]?.loading === state.loading
        )
          continue;
        checkedThreads[index] = state.threads;
        const selected = selectFleetState(state, view, threadId, snapshot[index]);
        if (selected === snapshot[index]) continue;
        next ??= snapshot.slice();
        next[index] = selected;
      }
      snapshot = next ?? snapshot;
      return snapshot;
    },
  };
}

function useFleetSources(view: View, threadId?: string) {
  const fleet = useFleet();
  const { local, remotes, machines, selfId, cloud } = fleet;
  const [store, setStore] = useState(() => fleetSnapshot(local, remotes, view, threadId));
  if (store.local !== local || store.remotes !== remotes || store.threadId !== threadId)
    setStore(fleetSnapshot(local, remotes, view, threadId));
  const snapshot = useSyncExternalStore(store.subscribe, store.read, store.read);
  const activeLocal = store.local;
  const localState = activeLocal ? snapshot[0] : undefined;
  const offset = activeLocal ? 1 : 0;
  const remoteSources = [...store.remotes].flatMap(([id, controller], index) => {
    const machine = machines.find((entry) => String(entry.environment.id) === id);
    const state = snapshot[offset + index];
    if (machine === undefined || state === undefined) return [];
    return [{ environment: machine.environment, controller, state }];
  });

  return {
    local:
      activeLocal && localState !== undefined
        ? { controller: activeLocal, state: localState }
        : null,
    remotes: remoteSources,
    machines,
    selfId,
    cloudAgents: cloud?.cloudAgents ?? [],
    cloudThreads: cloud?.cloudThreads ?? [],
    localLoading: localState?.loading === true,
    remoteLoading: remoteSources.some(({ state }) => state.loading),
    remoteFailed: remoteSources.some(({ state }) => state.error !== null),
    cloudLoading: cloud?.loading === true,
    fleetLoading: fleet.loading || store.remotes !== remotes,
    userId: cloud?.userId ?? null,
  };
}

const threadInputOf = (sources: ReturnType<typeof useFleetSources>): UnifiedThreadInput => ({
  local: sources.local,
  remotes: sources.remotes,
  cloudAgents: sources.cloudAgents,
  cloudThreads: sources.cloudThreads,
  selfId: sources.selfId,
  resolveCloudHost: makeCloudHostResolver(sources.machines, sources.selfId),
});

const agentInputOf = (sources: ReturnType<typeof useFleetSources>): UnifiedAgentInput => ({
  local:
    sources.local === null
      ? null
      : { controller: sources.local.controller, agents: sources.local.state.agents },
  remotes: sources.remotes.map(({ environment, controller, state }) => ({
    environment,
    controller,
    agents: state.agents,
  })),
  cloud: sources.cloudAgents,
  resolveCloudHost: makeCloudHostResolver(sources.machines, sources.selfId),
});

export const FleetAgentsContext = createContext<ReturnType<typeof useAgentDirectory>>({
  rows: [],
  defaults: [],
  master: undefined,
  loading: false,
});

export function useAgentDirectory() {
  const sources = useFleetSources("agents");
  const loading =
    sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading;
  const [selection, select] = useState<{ userId: string | null; id: string }>();
  const selectedId = selection?.userId === sources.userId ? selection.id : undefined;
  const directory = fleetAgentDirectory(agentInputOf(sources), selectedId);
  const id = directory.master?.agent.id;
  if (!loading && id && id !== selectedId) select({ userId: sources.userId, id });
  return { ...directory, loading };
}

export function useUnifiedAgents() {
  return use(FleetAgentsContext);
}

export function useUnifiedThreads(): {
  readonly rows: readonly UnifiedThreadRow[];
  readonly loading: boolean;
  readonly failed: boolean;
} {
  const sources = useFleetSources("threads");
  return {
    rows: buildUnifiedThreads(threadInputOf(sources)),
    loading:
      sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
    failed: sources.remoteFailed,
  };
}

export function useResolvedThread(threadId: string): ResolvedThread {
  const sources = useFleetSources("target", threadId);
  return resolveThreadTarget(
    threadInputOf(sources),
    threadId,
    sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
  );
}

export function useResolvedAgent(agentId: string): ResolvedAgent {
  const sources = useFleetSources("agents");
  return resolveAgentTarget(
    agentInputOf(sources),
    agentId,
    sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
  );
}

export function useEnvironmentHostCounts(): ReadonlyMap<
  string | "local",
  { readonly agents: number; readonly threads: number }
> {
  const sources = useFleetSources("counts");
  const { master } = useUnifiedAgents();
  return buildEnvironmentHostCounts({
    ...threadInputOf(sources),
    ...(master && { selectedId: master.agent.id }),
    hosts: ["local", ...sources.machines.map((machine) => String(machine.environment.id))],
  });
}

export function useFleetAgents() {
  return useUnifiedAgents().rows;
}

export function useFleetThreads() {
  return useUnifiedThreads();
}

export function useSidebarCloudThreads() {
  const { cloud } = useFleet();
  const primary = new Set(cloud?.cloudAgents.map((agent) => agent.primaryThreadId));
  return (
    cloud?.cloudThreads.filter(
      (thread) => thread.deletedAt === null && thread.agentId === null && !primary.has(thread.id),
    ) ?? []
  );
}
