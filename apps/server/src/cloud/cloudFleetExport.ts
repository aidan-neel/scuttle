import type { Database } from "bun:sqlite";
import {
  CLOUD_AGENT_ITEMS_MAX,
  CLOUD_AGENTS_MAX,
  CLOUD_THREADS_MAX,
  CLOUD_TURNS_PER_THREAD_MAX,
  CloudAgent,
  type CloudAgentMemory,
  type CloudAgentIssue,
  CloudThread,
  CloudTurn,
  type EnvironmentBinding,
  isSshEnvironmentId,
  SYNC_AGENTS_MAX_BODY_BYTES,
  SYNC_THREADS_MAX_BODY_BYTES,
  type SyncCloudAgentsRequest,
  type SyncCloudThreadsRequest,
} from "@scuttle/contracts";
import { encodeBotAvatar } from "@scuttle/shared/botAvatar";
import * as Schema from "effect/Schema";
import { listIssues } from "../services/agent/agentIssueStore.ts";
import { readScratchpad } from "../services/agent/agentScratchpadStore.ts";
import { listAgents, listMemories } from "../services/agent/agentStore.ts";
import { listEnvironmentHandoffs } from "../services/environment/environmentHandoffStore.ts";
import type { LocalGitProject } from "../services/localGitProjects.ts";
import { safeJsonParse } from "../services/rowDecoders.ts";
import { listAllThreads } from "../services/threadStore.ts";
import type { TurnRow } from "../services/turnQueries.ts";
import type { FleetCache } from "./cloudFleetCache.ts";

const withoutImages = (text: string) =>
  text.replace(/data:image\/[^,\s]+;base64,[a-z0-9+/=]+/gi, "[image]");
const clip = (value: string, max: number) => {
  const text = withoutImages(value);
  if (Buffer.byteLength(text) <= max) return text;

  const buffer = Buffer.alloc(max);
  const size = buffer.write(text);

  return buffer.toString("utf8", 0, size);
};

const turnsFor = (db: Database, thread: CloudThread) => {
  const rows = db
    .query<TurnRow & { final_report: string | null }, [string, number]>(
      `SELECT id, thread_id, seq, user_message, assistant_message, final_report, status, error,
      model_selection_json, usage_json, cost_usd, started_at, completed_at FROM turns
      WHERE thread_id=? AND status IN ('completed','failed','interrupted') ORDER BY seq DESC LIMIT ?`,
    )
    .all(thread.id, CLOUD_TURNS_PER_THREAD_MAX);

  return rows
    .reverse()
    .map((row) => {
      const selection = safeJsonParse(row.model_selection_json);
      const usage = row.usage_json ? safeJsonParse(row.usage_json) : null;

      return {
        threadId: thread.id,
        turnId: row.id,
        seq: row.seq,
        userMessage: clip(row.user_message, 65536),
        assistantMessage: clip(row.assistant_message, 131072),
        finalReport: row.final_report === null ? null : clip(row.final_report, 65536),
        status: row.status,
        errorMessage: row.error === null ? null : clip(row.error, 16384),
        modelSelection: Schema.is(CloudTurn.fields.modelSelection)(selection)
          ? selection
          : thread.modelSelection,
        usage: Schema.is(CloudTurn.fields.usage)(usage) ? usage : null,
        costUsd: row.cost_usd,
        createdAt: row.started_at,
        completedAt: row.completed_at,
        updatedAt: row.completed_at ?? row.started_at,
      };
    })
    .filter(Schema.is(CloudTurn));
};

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

    for (const turn of turnsFor(db, thread)) {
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
      const pad = readScratchpad(db, a.id);
      const memories = listMemories(db, a.id, CLOUD_AGENT_ITEMS_MAX).map((m) => ({
        id: m.id,
        kind: m.category,
        content: m.content.slice(0, 16384),
        pinned: m.pinned,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        deletedAt: null,
      }));
      const issues = listIssues(db, a.id).map((i) => ({
        id: i.id,
        key: i.key,
        title: i.title.slice(0, 500),
        description: i.description.slice(0, 16384),
        state: i.state,
        priority: i.priority,
        updatedAt: i.updatedAt,
        deletedAt: null,
      }));

      const agent = {
        id: a.id,
        ...(a.kind === "orchestrator" ? { isDefault: true } : {}),
        name: a.name.slice(0, 200),
        identiconStyle: a.avatar ? encodeBotAvatar(a.avatar) : null,
        purpose: a.purpose.slice(0, 4096),
        instructionsMd: a.instructionsMd.slice(0, 65536),
        runtime: a.runtime,
        modelSelection: a.modelSelection,
        modelStack: a.modelStack,
        useGlobalContext: a.useGlobalContext ?? true,
        checkInIntervalMinutes: a.checkInIntervalMinutes ?? null,
        lastCheckInAt: a.lastCheckInAt ?? null,
        lastSummary: a.lastSummary?.slice(0, 16384) ?? null,
        pinned: a.pinned,
        needsAttention: a.needsAttention,
        primaryThreadId: a.primaryThreadId,
        cloudProjectId: projects.get(a.projectId) ?? previous?.cloudProjectId ?? null,
        projectName: a.projectName.slice(0, 200),
        cwd: a.projectPath,
        environmentId: environment?.id ?? self,
        environmentName: environment?.name ?? null,
        bindingVersion,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        deletedAt: null,
        scratchpad: pad.updatedAt ? { content: pad.content, updatedAt: pad.updatedAt } : null,
        memories: [...memories, ...(previous?.memories.filter((m) => m.deletedAt) ?? [])].slice(
          0,
          CLOUD_AGENT_ITEMS_MAX,
        ),
        issues: [...issues, ...(previous?.issues.filter((i) => i.deletedAt) ?? [])].slice(
          0,
          CLOUD_AGENT_ITEMS_MAX,
        ),
      };
      if (Schema.is(CloudAgent)(agent)) records.push(agent);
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
      if (t.worker || (environment && bindingVersion > 1)) continue;

      const thread = {
        id: t.id,
        title: t.title.slice(0, 500),
        branch: t.branch.slice(0, 512) || null,
        runtime: t.runtime,
        runtimeMode: t.runtimeMode,
        interactionMode: t.interactionMode,
        modelSelection: t.modelSelection,
        status:
          t.status.kind === "error"
            ? { kind: "error", message: clip(t.status.message, 4096) }
            : t.status,
        settledAt: t.settledAt ?? null,
        activeSummary: t.activeSummary ? withoutImages(t.activeSummary).slice(-16384) : null,
        agentId,
        pinnedAt: t.pinnedAt ?? null,
        archivedAt: t.archivedAt ?? null,
        unreadAt: t.unreadAt ?? null,
        handoffs: listEnvironmentHandoffs(db, t.id)
          .slice(-100)
          .map((h) => ({ ...h, summary: withoutImages(h.summary).slice(0, 4096) })),
        cloudProjectId:
          projects.get(t.projectId) ?? cache.threads.get(t.id)?.cloudProjectId ?? null,
        projectName: t.projectName.slice(0, 200),
        cwd: t.cwd,
        environmentId: environment?.id ?? self,
        environmentName: environment?.name ?? null,
        bindingVersion,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        deletedAt: null,
      };
      if (Schema.is(CloudThread)(thread)) records.push(thread);
    }

    const deleted = cache.threads.rows().filter((t) => t.deletedAt && t.environmentId === self);

    return threadBatches(db, [...deleted, ...records].slice(0, CLOUD_THREADS_MAX));
  };

  return { exportAgents, exportThreads };
};
