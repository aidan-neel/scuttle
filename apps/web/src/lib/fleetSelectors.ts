import {
  type Agent,
  type CloudAgent,
  type CloudThread,
  type EnvironmentBinding,
  EnvironmentId,
  SCRATCH_PROJECT_NAME,
  type FleetEnvironment,
  type Thread,
} from "@scuttle/contracts";
import { environmentConnectionState } from "./fleet.tsx";
import { collectDelegatedThreadIds, selectSidebarThreads } from "./sidebarThreads.ts";
import type { WorkspaceController } from "./workspaceController.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";

export type CloudHostState = "connecting" | "idle" | "offline";

export interface CloudHostInfo {
  readonly environment: EnvironmentBinding | null;
  readonly hostName: string;
  readonly hostState: CloudHostState;
}

export type CloudHostResolver = (record: {
  readonly environmentId: string | null;
  readonly environmentName: string | null;
}) => CloudHostInfo;

export type UnifiedAgentRow =
  | {
      readonly kind: "live";
      readonly location: "local";
      readonly agent: Agent;
      readonly controller: WorkspaceController | null;
      readonly environment: null;
      readonly hostName: null;
      readonly online: true;
    }
  | {
      readonly kind: "live";
      readonly location: "remote";
      readonly agent: Agent;
      readonly controller: WorkspaceController;
      readonly environment: EnvironmentBinding;
      readonly hostName: string;
      readonly online: true;
    }
  | {
      readonly kind: "cloud";
      readonly agent: CloudAgent;
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
      readonly hostState: CloudHostState;
      readonly online: false;
    };

export type UnifiedThreadRow =
  | {
      readonly kind: "live";
      readonly location: "local" | "remote";
      readonly thread: Thread;
      readonly controller: WorkspaceController;
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string | null;
      readonly online: true;
    }
  | {
      readonly kind: "cloud";
      readonly thread: CloudThread;
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
      readonly hostState: CloudHostState;
      readonly online: false;
    };

export type ResolvedThread =
  | Extract<UnifiedThreadRow, { readonly kind: "live" }>
  | {
      readonly kind: "connecting";
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
      readonly cloudThread: CloudThread | null;
    }
  | {
      readonly kind: "idle";
      readonly environment: EnvironmentBinding;
    }
  | {
      readonly kind: "offline";
      readonly cloudThread: CloudThread;
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
    }
  | { readonly kind: "loading" }
  | { readonly kind: "not-found" };

export type ResolvedAgent =
  | Extract<UnifiedAgentRow, { readonly kind: "live" }>
  | {
      readonly kind: "connecting";
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
      readonly cloudAgent: CloudAgent | null;
    }
  | {
      readonly kind: "offline";
      readonly cloudAgent: CloudAgent;
      readonly environment: EnvironmentBinding | null;
      readonly hostName: string;
    }
  | { readonly kind: "loading" }
  | { readonly kind: "not-found" };

export interface LocalAgentSource {
  readonly controller: WorkspaceController;
  readonly agents: readonly Agent[];
}

export interface RemoteAgentSource {
  readonly environment: EnvironmentBinding;
  readonly controller: WorkspaceController;
  readonly agents: readonly Agent[];
}

export interface UnifiedAgentInput {
  readonly local: LocalAgentSource | null;
  readonly remotes: readonly RemoteAgentSource[];
  readonly cloud: readonly CloudAgent[];
  readonly resolveCloudHost: CloudHostResolver;
}

export type FleetState = Pick<
  WorkspaceState,
  | "threads"
  | "agents"
  | "agentThreadIds"
  | "delegationLinks"
  | "agentWork"
  | "threadDelegations"
  | "loading"
  | "error"
>;

export interface LocalThreadSource {
  readonly controller: WorkspaceController;
  readonly state: FleetState;
}

export interface RemoteThreadSource {
  readonly environment: EnvironmentBinding;
  readonly controller: WorkspaceController;
  readonly state: FleetState;
}

export interface UnifiedThreadInput {
  readonly local: LocalThreadSource | null;
  readonly remotes: readonly RemoteThreadSource[];
  readonly cloudAgents: readonly CloudAgent[];
  readonly cloudThreads: readonly CloudThread[];
  readonly selfId: string | null;
  readonly resolveCloudHost: CloudHostResolver;
}

export const makeCloudHostResolver = (
  machines: readonly FleetEnvironment[],
  selfId: string | null,
): CloudHostResolver => {
  const byId = new Map(machines.map((machine) => [String(machine.environment.id), machine]));

  return ({ environmentId, environmentName }) => {
    const local = environmentId === null || environmentId === selfId;
    if (local) {
      return { environment: null, hostName: "This machine", hostState: "connecting" };
    }

    const machine = byId.get(environmentId);
    const name = machine?.environment.name ?? environmentName ?? "Unknown machine";
    const environment =
      machine !== undefined
        ? { id: machine.environment.id, name: machine.environment.name }
        : environmentName !== null
          ? { id: EnvironmentId.make(environmentId), name: environmentName }
          : null;
    const state = environmentConnectionState(machine);
    const hostState = state === "online" ? "connecting" : state;

    return { environment, hostName: name, hostState };
  };
};

function agentRows(input: UnifiedAgentInput): readonly UnifiedAgentRow[] {
  const rows = new Map<string, UnifiedAgentRow>();
  const cloud = input.cloud.filter((agent) => !agent.deletedAt);
  const cloudById = new Map(cloud.map((agent) => [agent.id, agent]));
  const remoteIds = new Set(
    input.remotes.flatMap((remote) => remote.agents.map((agent) => agent.id)),
  );

  if (input.local !== null) {
    for (const agent of input.local.agents) {
      const pointed =
        agent.environment !== undefined && (remoteIds.has(agent.id) || cloudById.has(agent.id));
      if (pointed) continue;
      rows.set(agent.id, {
        kind: "live",
        location: "local",
        agent,
        controller: input.local.controller,
        environment: null,
        hostName: null,
        online: true,
      });
    }
  }

  for (const remote of input.remotes) {
    for (const agent of remote.agents) {
      if (rows.has(agent.id)) continue;
      rows.set(agent.id, {
        kind: "live",
        location: "remote",
        agent,
        controller: remote.controller,
        environment: remote.environment,
        hostName: remote.environment.name,
        online: true,
      });
    }
  }

  for (const agent of cloudById.values()) {
    if (rows.has(agent.id)) continue;
    const host = input.resolveCloudHost(agent);
    rows.set(agent.id, {
      kind: "cloud",
      agent,
      environment: host.environment,
      hostName: host.hostName,
      hostState: host.hostState,
      online: false,
    });
  }

  return [...rows.values()];
}

const isMaster = (row: UnifiedAgentRow) => {
  if (row.kind === "live" || row.agent.isDefault !== undefined) return row.agent.isDefault;
  // Older cloud snapshots omitted isDefault. Only recognize the built-in scratch profile.
  return (
    row.agent.projectName === SCRATCH_PROJECT_NAME &&
    row.agent.instructionsMd.startsWith(
      `# ${row.agent.name}\n\nYou are **${row.agent.name}**, the default master Scuttle orchestrator across all registered projects, persistent agents, and linked machines.`,
    )
  );
};

type AgentIdentity = { readonly createdAt: string; readonly id: string };

const byCreation = (a: AgentIdentity, b: AgentIdentity) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

export function agentChoices(agents: readonly Agent[], master?: Agent) {
  const defaults = agents.filter((agent) => agent.isDefault);
  const selected = master ?? defaults.sort(byCreation)[0];
  if (!selected || (defaults.length === 1 && defaults[0]?.id === selected.id)) return agents;
  return [selected, ...agents.filter((agent) => !agent.isDefault)];
}

export function fleetAgentDirectory(input: UnifiedAgentInput, selectedId?: string) {
  const rows = agentRows(input);
  const defaults = rows.filter(isMaster).sort((a, b) => byCreation(a.agent, b.agent));
  const live = defaults.filter((row) => row.kind === "live");
  const master = live.find((row) => row.agent.id === selectedId) ?? live[0];
  const selected = master ?? defaults[0];
  return { master, defaults, rows: rows.filter((row) => row === selected || !isMaster(row)) };
}

export function buildUnifiedAgents(input: UnifiedAgentInput): readonly UnifiedAgentRow[] {
  return fleetAgentDirectory(input).rows;
}

const spawnedOf = (state: FleetState) => ({
  agentThreadIds: state.agentThreadIds,
  delegatedThreadIds: collectDelegatedThreadIds(
    state.delegationLinks,
    state.agentWork,
    state.threadDelegations,
  ),
});

const visibleThreads = (state: FleetState) =>
  selectSidebarThreads(state.threads, spawnedOf(state), null);

export function buildUnifiedThreads(input: UnifiedThreadInput): readonly UnifiedThreadRow[] {
  const rows = new Map<string, UnifiedThreadRow>();
  const liveIds = new Set<string>();
  const cloud = input.cloudThreads.filter(
    (thread) => !thread.deletedAt && thread.settledAt === null,
  );
  const cloudById = new Map(cloud.map((thread) => [thread.id, thread]));
  const primaryIds = new Set(
    input.cloudAgents.filter((agent) => !agent.deletedAt).map((agent) => agent.primaryThreadId),
  );

  if (input.local !== null) {
    for (const thread of visibleThreads(input.local.state)) {
      if (thread.remoteThreadId !== undefined) continue;
      const key = `local:${thread.id}`;
      if (rows.has(key)) continue;
      rows.set(key, {
        kind: "live",
        location: "local",
        thread,
        controller: input.local.controller,
        environment: null,
        hostName: null,
        online: true,
      });
      liveIds.add(thread.id);
    }
  }

  for (const remote of input.remotes) {
    for (const thread of visibleThreads(remote.state)) {
      if (thread.remoteThreadId !== undefined) continue;
      const key = `${String(remote.environment.id)}:${thread.id}`;
      if (rows.has(key)) continue;
      rows.set(key, {
        kind: "live",
        location: "remote",
        thread,
        controller: remote.controller,
        environment: remote.environment,
        hostName: remote.environment.name,
        online: true,
      });
      liveIds.add(thread.id);
    }
  }

  const hiddenWorkerIds = new Set<string>();
  const collectHidden = (state: FleetState) => {
    const spawned = spawnedOf(state);
    for (const id of spawned.delegatedThreadIds) hiddenWorkerIds.add(id);
    for (const thread of state.threads) {
      if (thread.worker !== undefined) hiddenWorkerIds.add(thread.id);
    }
  };
  if (input.local !== null) collectHidden(input.local.state);
  for (const remote of input.remotes) collectHidden(remote.state);

  for (const thread of cloudById.values()) {
    if (
      thread.agentId !== null ||
      primaryIds.has(thread.id) ||
      liveIds.has(thread.id) ||
      hiddenWorkerIds.has(thread.id)
    )
      continue;
    const host = input.resolveCloudHost(thread);
    const key = `cloud:${host.environment?.id ?? thread.environmentId ?? "local"}:${thread.id}`;
    if (rows.has(key)) continue;
    rows.set(key, {
      kind: "cloud",
      thread,
      environment: host.environment,
      hostName: host.hostName,
      hostState: host.hostState,
      online: false,
    });
  }

  if (input.local !== null) {
    for (const pointer of visibleThreads(input.local.state)) {
      if (pointer.remoteThreadId === undefined) continue;
      const targetId = pointer.remoteThreadId;
      if (liveIds.has(targetId) || cloudById.has(targetId)) continue;
      const key = `local:${pointer.id}`;
      if (rows.has(key)) continue;
      rows.set(key, {
        kind: "live",
        location: "local",
        thread: pointer,
        controller: input.local.controller,
        environment: null,
        hostName: null,
        online: true,
      });
    }
  }

  return [...rows.values()].sort((left, right) =>
    right.thread.updatedAt.localeCompare(left.thread.updatedAt),
  );
}

const hostKeyOfCloud = (
  record: { readonly environmentId: string | null },
  selfId: string | null,
): string | "local" =>
  record.environmentId === null || record.environmentId === selfId ? "local" : record.environmentId;

const activeLiveThread = (thread: Thread) =>
  thread.settledAt === undefined && thread.archivedAt === undefined;

const activeCloudThread = (thread: CloudThread) =>
  thread.deletedAt === null && thread.settledAt === null && thread.archivedAt === null;

export const buildEnvironmentHostCounts = (
  input: UnifiedThreadInput & { readonly hosts?: readonly string[]; readonly selectedId?: string },
): ReadonlyMap<string | "local", { readonly agents: number; readonly threads: number }> => {
  const counts = new Map<string | "local", { agents: number; threads: number }>();
  const ensure = (key: string | "local") => {
    const existing = counts.get(key);
    if (existing !== undefined) return existing;
    const created = { agents: 0, threads: 0 };
    counts.set(key, created);
    return created;
  };
  ensure("local");
  for (const host of input.hosts ?? []) ensure(host);

  const { rows: agentRows } = fleetAgentDirectory(
    {
      local:
        input.local === null
          ? null
          : { controller: input.local.controller, agents: input.local.state.agents },
      remotes: input.remotes.map((remote) => ({
        environment: remote.environment,
        controller: remote.controller,
        agents: remote.state.agents,
      })),
      cloud: input.cloudAgents,
      resolveCloudHost: input.resolveCloudHost,
    },
    input.selectedId,
  );
  for (const row of agentRows) {
    const key =
      row.kind === "live"
        ? row.location === "local"
          ? "local"
          : String(row.environment?.id)
        : hostKeyOfCloud(row.agent, input.selfId);
    ensure(key).agents += 1;
  }

  const primaryIds = new Set(
    input.cloudAgents.filter((agent) => !agent.deletedAt).map((agent) => agent.primaryThreadId),
  );
  const hiddenWorkerIds = new Set<string>();
  const collectHidden = (state: FleetState) => {
    const spawned = spawnedOf(state);
    for (const id of spawned.delegatedThreadIds) hiddenWorkerIds.add(id);
    for (const thread of state.threads) {
      if (thread.worker !== undefined) hiddenWorkerIds.add(thread.id);
    }
  };
  const liveIds = new Set<string>();
  if (input.local !== null) {
    collectHidden(input.local.state);
    for (const thread of visibleThreads(input.local.state)) {
      if (thread.remoteThreadId !== undefined || !activeLiveThread(thread)) continue;
      ensure("local").threads += 1;
      liveIds.add(thread.id);
    }
  }
  for (const remote of input.remotes) {
    collectHidden(remote.state);
    const key = String(remote.environment.id);
    for (const thread of visibleThreads(remote.state)) {
      if (thread.remoteThreadId !== undefined || !activeLiveThread(thread)) continue;
      ensure(key).threads += 1;
      liveIds.add(thread.id);
    }
  }
  for (const thread of input.cloudThreads) {
    if (
      !activeCloudThread(thread) ||
      thread.agentId !== null ||
      primaryIds.has(thread.id) ||
      liveIds.has(thread.id) ||
      hiddenWorkerIds.has(thread.id)
    )
      continue;
    ensure(hostKeyOfCloud(thread, input.selfId)).threads += 1;
  }

  return counts;
};

export { resolveAgentTarget, resolveThreadTarget } from "./fleetTargetResolve.ts";
