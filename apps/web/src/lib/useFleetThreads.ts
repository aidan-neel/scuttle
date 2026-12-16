import type {
  Agent,
  CloudAgent,
  CloudThread,
  EnvironmentBinding,
  Thread,
} from "@scuttle/contracts";
import { useState, useSyncExternalStore } from "react";
import { isReachable, useFleet } from "./fleet.tsx";
import { collectDelegatedThreadIds, selectSidebarThreads } from "./sidebarThreads.ts";
import type { WorkspaceController } from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

type Selection = string | null | undefined;

const matches = (selected: Selection, id: string | null | undefined, selfId: Selection) =>
  selected === undefined || selected === (id === selfId ? null : (id ?? null));

type AgentRow =
  | { kind: "local"; agent: Agent }
  | { kind: "remote"; agent: Agent; environment: EnvironmentBinding }
  | { kind: "cloud"; agent: CloudAgent };

export function mergeFleetAgents(
  local: readonly Agent[],
  remote: readonly { environment: EnvironmentBinding; agents: readonly Agent[] }[],
  selected: Selection,
  selfId: Selection,
  cloud: readonly CloudAgent[],
) {
  const agents = new Map<string, AgentRow>();
  const synced = new Set(cloud.filter((a) => !a.deletedAt).map((a) => a.id));

  for (const agent of local) {
    if (agent.environment && synced.has(agent.id)) continue;
    agents.set(agent.id, { kind: "local", agent });
  }

  for (const { environment, agents: live } of remote) {
    for (const agent of live) {
      if (agents.has(agent.id) || (agent.environment && synced.has(agent.id))) continue;
      agents.set(agent.id, { kind: "remote", agent, environment });
    }
  }

  for (const agent of cloud) {
    if (!agent.deletedAt && !agents.has(agent.id)) agents.set(agent.id, { kind: "cloud", agent });
  }

  return [...agents.values()].filter((row) => {
    if (row.kind === "cloud") return matches(selected, row.agent.environmentId, selfId);

    return matches(selected, row.kind === "remote" ? row.environment.id : null, selfId);
  });
}

interface RemoteThreads {
  readonly environment: EnvironmentBinding;
  readonly threads: readonly Thread[];
}

const row = (thread: Thread, host?: EnvironmentBinding, selfId?: string | null) => {
  const pointer = thread.environment && thread.remoteThreadId;
  const destination = pointer ? thread.environment : host;
  const environment = destination?.id === selfId ? undefined : destination;
  const threadId = pointer || thread.id;

  return {
    kind: "live" as const,
    thread,
    threadId,
    environment,
    key: JSON.stringify([environment?.id, threadId]),
  };
};

type FleetThreadRow =
  | ReturnType<typeof row>
  | {
      kind: "cloud";
      thread: CloudThread;
      threadId: string;
      environment: undefined;
      key: string;
    };

export function mergeFleetThreads(
  local: readonly Thread[],
  remote: readonly RemoteThreads[],
  selected?: string | null,
  selfId?: string | null,
  cloud: readonly CloudThread[] = [],
) {
  const rows = new Map<string, FleetThreadRow>();
  const live = new Set<string>();
  const add = (thread: Thread, host?: EnvironmentBinding) => {
    const item = row(thread, host, selfId);
    if (!thread.remoteThreadId) live.add(thread.id);
    if (!matches(selected, item.environment?.id, selfId)) return;
    if (!thread.remoteThreadId || !rows.has(item.key)) rows.set(item.key, item);
  };
  for (const thread of local) add(thread);
  for (const { environment, threads } of remote) {
    for (const thread of threads) add(thread, environment);
  }

  for (const thread of cloud) {
    if (thread.deletedAt || thread.agentId || live.has(thread.id)) continue;
    if (!matches(selected, thread.environmentId, selfId)) continue;
    const key = JSON.stringify([
      thread.environmentId === selfId ? null : thread.environmentId,
      thread.id,
    ]);
    rows.set(key, { kind: "cloud", thread, threadId: thread.id, environment: undefined, key });
  }

  return [...rows.values()].sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
}

function fleetSnapshot(
  local: WorkspaceController | null,
  remotes: ReadonlyMap<string, WorkspaceController>,
) {
  const controllers = local ? [local, ...remotes.values()] : [...remotes.values()];
  let snapshot: readonly WorkspaceState[] = [];
  return {
    remotes,
    local,
    subscribe(listener: () => void) {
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

const visible = (state: WorkspaceState) =>
  selectSidebarThreads(
    state.threads,
    {
      agentThreadIds: state.agentThreadIds,
      delegatedThreadIds: collectDelegatedThreadIds(
        state.delegationLinks,
        state.agentWork,
        state.threadDelegations,
      ),
    },
    null,
  );

function useFleetSources(includeLocal: boolean) {
  const fleet = useFleet();
  const { remotes, machines, all, current, selfId, cloud } = fleet;
  const local = includeLocal ? fleet.local : null;
  const [store, setStore] = useState(() => fleetSnapshot(local, remotes));
  if (store.local !== local || store.remotes !== remotes) setStore(fleetSnapshot(local, remotes));
  const snapshot = useSyncExternalStore(store.subscribe, store.read, store.read);
  const ids = [...store.remotes.keys()];
  const remote = snapshot.slice(local ? 1 : 0).flatMap((state, index) => {
    const machine = machines.find((entry) => entry.environment.id === ids[index]);

    return machine && isReachable(machine)
      ? [{ environment: machine.environment, state, agents: state.agents }]
      : [];
  });

  return {
    primary: local ? snapshot[0] : undefined,
    selected: all ? undefined : (current?.environment.id ?? null),
    remote,
    selfId,
    cloud,
  };
}

export function useFleetAgents(agents: readonly Agent[]) {
  const { remote, selected, selfId, cloud } = useFleetSources(false);

  return mergeFleetAgents(agents, remote, selected, selfId, cloud?.cloudAgents ?? []);
}

export function useSidebarCloudThreads() {
  const { cloud, selfId, current, all } = useFleet();
  const primary = new Set(cloud?.cloudAgents.map((agent) => agent.primaryThreadId));
  const selected = all ? undefined : (current?.environment.id ?? null);

  return (
    cloud?.cloudThreads.filter(
      (thread) =>
        !thread.agentId &&
        !primary.has(thread.id) &&
        matches(selected, thread.environmentId, selfId),
    ) ?? []
  );
}

export function useFleetThreads() {
  const { primary, remote, selected, selfId, cloud } = useFleetSources(true);
  const hosts = remote.map(({ state, environment }) => ({ environment, threads: visible(state) }));
  const synced = useSidebarCloudThreads();
  const excluded = new Set<string>();
  for (const state of [primary, ...remote.map((host) => host.state)]) {
    for (const thread of state?.threads ?? []) {
      if (!thread.remoteThreadId) excluded.add(thread.id);
    }
  }

  return {
    rows: mergeFleetThreads(
      primary ? visible(primary) : [],
      hosts,
      selected,
      selfId,
      synced.filter((thread) => !excluded.has(thread.id)),
    ),
    loading: cloud?.loading || remote.some(({ state }) => state.loading),
    failed: remote.some(({ state }) => state.error !== null),
  };
}
