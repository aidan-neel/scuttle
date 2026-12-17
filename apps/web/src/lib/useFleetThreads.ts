import { useSyncExternalStore, useState } from "react";
import { useFleet } from "./fleet.tsx";
import {
  buildEnvironmentHostCounts,
  buildUnifiedAgents,
  buildUnifiedThreads,
  makeCloudHostResolver,
  resolveAgentTarget,
  resolveThreadTarget,
  type ResolvedAgent,
  type ResolvedThread,
  type UnifiedAgentInput,
  type UnifiedAgentRow,
  type UnifiedThreadInput,
  type UnifiedThreadRow,
} from "./fleetSelectors.ts";
import type { WorkspaceController } from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

export type * from "./fleetSelectors.ts";
export {
  buildEnvironmentHostCounts,
  buildUnifiedAgents,
  buildUnifiedThreads,
  makeCloudHostResolver,
  resolveAgentTarget,
  resolveThreadTarget,
} from "./fleetSelectors.ts";

interface FleetSnapshotStore {
  readonly local: WorkspaceController | null;
  readonly remotes: ReadonlyMap<string, WorkspaceController>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly read: () => readonly WorkspaceState[];
}

function fleetSnapshot(
  local: WorkspaceController | null,
  remotes: ReadonlyMap<string, WorkspaceController>,
): FleetSnapshotStore {
  const controllers = local ? [local, ...remotes.values()] : [...remotes.values()];
  let snapshot: readonly WorkspaceState[] = controllers.map(({ store }) => store.getState());

  return {
    local,
    remotes,
    subscribe(listener) {
      const unsubscribers = controllers.map(({ store }) => store.subscribe(listener));
      return () => {
        for (const unsubscribe of unsubscribers) unsubscribe();
      };
    },
    read() {
      if (controllers.some(({ store }, index) => snapshot[index] !== store.getState())) {
        snapshot = controllers.map(({ store }) => store.getState());
      }
      return snapshot;
    },
  };
}

function useFleetSources() {
  const fleet = useFleet();
  const { local, remotes, machines, selfId, cloud } = fleet;
  const [store, setStore] = useState(() => fleetSnapshot(local, remotes));
  if (store.local !== local || store.remotes !== remotes) setStore(fleetSnapshot(local, remotes));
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
    fleetLoading: fleet.loading,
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

export function useUnifiedAgents(): {
  readonly rows: readonly UnifiedAgentRow[];
  readonly loading: boolean;
} {
  const sources = useFleetSources();
  return {
    rows: buildUnifiedAgents(agentInputOf(sources)),
    loading:
      sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
  };
}

export function useUnifiedThreads(): {
  readonly rows: readonly UnifiedThreadRow[];
  readonly loading: boolean;
  readonly failed: boolean;
} {
  const sources = useFleetSources();
  return {
    rows: buildUnifiedThreads(threadInputOf(sources)),
    loading:
      sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
    failed: sources.remoteFailed,
  };
}

export function useResolvedThread(threadId: string): ResolvedThread {
  const sources = useFleetSources();
  return resolveThreadTarget(
    threadInputOf(sources),
    threadId,
    sources.fleetLoading || sources.cloudLoading || sources.localLoading || sources.remoteLoading,
  );
}

export function useResolvedAgent(agentId: string): ResolvedAgent {
  const sources = useFleetSources();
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
  const sources = useFleetSources();
  return buildEnvironmentHostCounts({
    ...threadInputOf(sources),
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
