import type { Database } from "bun:sqlite";
import {
  CLOUD_AGENTS_MAX,
  CLOUD_THREADS_MAX,
  type CloudAgent,
  type CloudAgentMemory,
  type CloudAgentIssue,
  type CloudThread,
  type CloudTurn,
  type EnvironmentBinding,
  isSshEnvironmentId,
  SYNC_AGENTS_MAX_BODY_BYTES,
  SYNC_THREADS_MAX_BODY_BYTES,
  type SyncCloudAgentsRequest,
  type SyncCloudThreadsRequest,
} from "@scuttle/contracts";
import { listAgents } from "../services/agent/agentStore.ts";
import type { LocalGitProject } from "../services/localGitProjects.ts";
import { listAllThreads } from "../services/threadStore.ts";
import type { FleetCache } from "./cloudFleetCache.ts";
import { agentRecord, threadRecord, turnRecords } from "./cloudFleetRecords.ts";

/** Connect doesn't know SSH hosts, so it sees work there as this machine's. */
const linkedBinding = (binding: EnvironmentBinding | undefined) =>
  isSshEnvironmentId(binding?.id) ? undefined : binding;

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value)) + 1;

function* agentBatches(agents: readonly CloudAgent[]): Generator<SyncCloudAgentsRequest> {
  let batch: CloudAgent[] = [];
  let bytes = 16;

  for (const agent of agents) {
    const profile = () => ({
      ...agent,
      memories: new Array<CloudAgentMemory>(),
      issues: new Array<CloudAgentIssue>(),
    });
    let part = profile();
    let total = size(part);

    for (const item of [...agent.memories, ...agent.issues]) {
      const extra = size(item);
      if (total + extra + 16 > SYNC_AGENTS_MAX_BODY_BYTES) {
        if (batch.length) yield { agents: batch };
        yield { agents: [part] };
        batch = [];
        bytes = 16;
        part = profile();
        total = size(part);
      }
      if ("kind" in item) part.memories.push(item);
      else part.issues.push(item);
      total += extra;
    }

    if (bytes + total > SYNC_AGENTS_MAX_BODY_BYTES) {
      yield { agents: batch };
      batch = [];
      bytes = 16;
    }
    batch.push(part);
    bytes += total;
  }

  yield { agents: batch };
}

function* threadBatches(
  db: Database,
  profiles: readonly CloudThread[],
): Generator<SyncCloudThreadsRequest> {
  let threads: CloudThread[] = [];
  let turns: CloudTurn[] = [];
  let bytes = 32;

  for (const thread of profiles) {
    const header = size(thread);
    if (bytes + header > SYNC_THREADS_MAX_BODY_BYTES) {
      yield { threads, turns };
      threads = [];
      turns = [];
      bytes = 32;
    }
    threads.push(thread);
    bytes += header;
    if (thread.deletedAt) continue;

    for (const turn of turnRecords(db, thread)) {
      const length = size(turn);
      if (bytes + length > SYNC_THREADS_MAX_BODY_BYTES || turns.length >= 2000) {
        yield { threads, turns };
        threads = [thread];
        turns = [];
        bytes = 32 + header;
      }
      bytes += length;
      turns.push(turn);
    }
  }

  yield { threads, turns };
}

export const localFleet = (
  db: Database,
  cache: FleetCache,
  self: string | null,
  repos: readonly LocalGitProject[],
) => {
  const projects = new Map(repos.map(({ project, remote }) => [project.id, remote.projectId]));

  const boundTo = (environment: EnvironmentBinding | undefined) => ({
    id: environment?.id ?? self,
    name: environment?.name ?? null,
  });

  const versions = (table: "agents" | "threads") => {
    const rows = db
      .query<{ id: string; binding_version: number }, []>(`SELECT id,binding_version FROM ${table}`)
      .all();

    return new Map(rows.map((row) => [row.id, row.binding_version]));
  };

  const exportAgents = () => {
    const bindings = versions("agents");
    const records: CloudAgent[] = [];

    for (const a of listAgents(db)) {
      const bindingVersion = bindings.get(a.id) ?? 1;
      const environment = linkedBinding(a.environment);
      if (environment && bindingVersion > 1) continue;

      const previous = cache.agents.get(a.id);
      const record = agentRecord(db, a, {
        cloudProjectId: projects.get(a.projectId) ?? previous?.cloudProjectId ?? null,
        environment: boundTo(environment),
        bindingVersion,
        deletedMemories: previous?.memories.filter((m) => m.deletedAt) ?? [],
        deletedIssues: previous?.issues.filter((i) => i.deletedAt) ?? [],
      });
      if (record) records.push(record);
    }

    const deleted = cache.agents.rows().filter((a) => a.deletedAt && a.environmentId === self);

    return agentBatches([...deleted, ...records].slice(0, CLOUD_AGENTS_MAX));
  };

  const exportThreads = () => {
    const bindings = versions("threads");
    const records: CloudThread[] = [];
    const primary = new Map(listAgents(db).map((a) => [a.primaryThreadId, a.id]));

    for (const t of listAllThreads(db)) {
      const agentId = primary.get(t.id) ?? null;
      const bindingVersion = bindings.get(t.id) ?? 1;
      const environment = linkedBinding(t.environment);
      if (t.worker || (t.spawned && agentId === null)) continue;
      if (environment && bindingVersion > 1) continue;

      const record = threadRecord(db, t, {
        agentId,
        cloudProjectId:
          projects.get(t.projectId) ?? cache.threads.get(t.id)?.cloudProjectId ?? null,
        environment: boundTo(environment),
        bindingVersion,
      });
      if (record) records.push(record);
    }

    const deleted = cache.threads.rows().filter((t) => t.deletedAt && t.environmentId === self);

    return threadBatches(db, [...deleted, ...records].slice(0, CLOUD_THREADS_MAX));
  };

  return { exportAgents, exportThreads };
};
