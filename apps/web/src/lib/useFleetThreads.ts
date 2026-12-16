import type { EnvironmentBinding, Thread } from "@scuttle/contracts";
import { useState, useSyncExternalStore } from "react";
import { useFleet } from "./fleet.tsx";
import { collectDelegatedThreadIds, selectSidebarThreads } from "./sidebarThreads.ts";
import type { WorkspaceController } from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

interface RemoteThreads {
  readonly environment: EnvironmentBinding;
  readonly threads: readonly Thread[];
}

const row = (thread: Thread, host?: EnvironmentBinding, selfId?: string | null) => {
  const pointer = thread.environment && thread.remoteThreadId;
  const destination = pointer ? thread.environment : host;
  const environment = destination?.id === selfId ? undefined : destination;
  const threadId = pointer || thread.id;
  return { thread, threadId, environment, key: JSON.stringify([environment?.id, threadId]) };
};

export function mergeFleetThreads(
  local: readonly Thread[],
  remote: readonly RemoteThreads[],
  selected?: string,
  selfId?: string | null,
) {
  const rows = new Map<string, ReturnType<typeof row>>();
  for (const thread of local) {
    const item = row(thread);
    if (selected === undefined || item.environment?.id === selected) rows.set(item.key, item);
  }

  for (const { environment, threads } of remote) {
    for (const thread of threads) {
      const item = row(thread, environment, selfId);
      if (selected !== undefined && item.environment?.id !== selected) continue;
      if (!thread.remoteThreadId || !rows.has(item.key)) rows.set(item.key, item);
    }
  }

  return [...rows.values()].sort((a, b) => b.thread.updatedAt.localeCompare(a.thread.updatedAt));
}

function fleetSnapshot(
  local: WorkspaceController | null,
  remotes: ReadonlyMap<string, WorkspaceController>,
) {
  const controllers = local ? [local, ...remotes.values()] : [];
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

export function useFleetThreads() {
  const { local, remotes, machines, all, current, selfId } = useFleet();
  const [store, setStore] = useState(() => fleetSnapshot(local, remotes));
  if (store.local !== local || store.remotes !== remotes) setStore(fleetSnapshot(local, remotes));
  const [primary, ...states] = useSyncExternalStore(store.subscribe, store.read, store.read);
  const ids = [...store.remotes.keys()];
  const remote = states.flatMap((state, index) => {
    const machine = machines.find((entry) => entry.environment.id === ids[index]);
    return machine ? [{ environment: machine.environment, threads: visible(state) }] : [];
  });
  return {
    rows: mergeFleetThreads(
      primary ? visible(primary) : [],
      remote,
      all ? undefined : current?.environment.id,
      selfId,
    ),
    loading: states.some((state) => state.loading),
    failed: states.some((state) => state.error !== null),
  };
}
