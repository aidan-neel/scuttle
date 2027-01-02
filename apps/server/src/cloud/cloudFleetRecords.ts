import type { Database } from "bun:sqlite";
import {
  type Agent,
  CLOUD_AGENT_ITEMS_MAX,
  CLOUD_TURNS_PER_THREAD_MAX,
  CloudAgent,
  type CloudAgentIssue,
  type CloudAgentMemory,
  CloudThread,
  CloudTurn,
  type Thread,
} from "@scuttle/contracts";
import { encodeBotAvatar } from "@scuttle/shared/botAvatar";
import * as Schema from "effect/Schema";
import { listIssues } from "../services/agent/agentIssueStore.ts";
import { readScratchpad } from "../services/agent/agentScratchpadStore.ts";
import { listMemories } from "../services/agent/agentStore.ts";
import { listEnvironmentHandoffs } from "../services/environment/environmentHandoffStore.ts";
import { safeJsonParse } from "../services/rowDecoders.ts";
import { publicFinalReport, type TurnRow } from "../services/turnQueries.ts";

const withoutImages = (text: string) =>
  text.replace(/data:image\/[^,\s]+;base64,[a-z0-9+/=]+/gi, "[image]");
const clip = (value: string, max: number) => {
  const text = withoutImages(value);
  if (Buffer.byteLength(text) <= max) return text;

  const buffer = Buffer.alloc(max);
  const size = buffer.write(text);

  return buffer.toString("utf8", 0, size);
};

interface RecordBinding {
  readonly cloudProjectId: CloudThread["cloudProjectId"];
  readonly environment: { readonly id: string | null; readonly name: string | null };
  readonly bindingVersion: number;
}

/** A thread's finished turns, newest last, clipped to what another machine accepts. */
export const turnRecords = (db: Database, thread: CloudThread) => {
  const rows = db
    .query<TurnRow & { final_report: string | null }, [string, number]>(
      `SELECT id, thread_id, seq, user_message, assistant_message, ${publicFinalReport} AS final_report, status, error,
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

/** A thread as another machine stores it, or null when a field can't be sent. */
export const threadRecord = (
  db: Database,
  t: Thread,
  binding: RecordBinding & { readonly agentId: string | null },
): CloudThread | null => {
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
    agentId: binding.agentId,
    pinnedAt: t.pinnedAt ?? null,
    archivedAt: t.archivedAt ?? null,
    unreadAt: t.unreadAt ?? null,
    handoffs: listEnvironmentHandoffs(db, t.id)
      .slice(-100)
      .map((h) => ({ ...h, summary: withoutImages(h.summary).slice(0, 4096) })),
    cloudProjectId: binding.cloudProjectId,
    projectName: t.projectName.slice(0, 200),
    cwd: t.cwd,
    environmentId: binding.environment.id,
    environmentName: binding.environment.name,
    bindingVersion: binding.bindingVersion,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    deletedAt: null,
  };

  return Schema.is(CloudThread)(thread) ? thread : null;
};

/** An agent as another machine stores it, or null when a field can't be sent. */
export const agentRecord = (
  db: Database,
  a: Agent,
  binding: RecordBinding & {
    readonly deletedMemories: readonly CloudAgentMemory[];
    readonly deletedIssues: readonly CloudAgentIssue[];
  },
): CloudAgent | null => {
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
    cloudProjectId: binding.cloudProjectId,
    projectName: a.projectName.slice(0, 200),
    cwd: a.projectPath,
    environmentId: binding.environment.id,
    environmentName: binding.environment.name,
    bindingVersion: binding.bindingVersion,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    deletedAt: null,
    scratchpad: pad.updatedAt ? { content: pad.content, updatedAt: pad.updatedAt } : null,
    memories: [...memories, ...binding.deletedMemories].slice(0, CLOUD_AGENT_ITEMS_MAX),
    issues: [...issues, ...binding.deletedIssues].slice(0, CLOUD_AGENT_ITEMS_MAX),
  };

  return Schema.is(CloudAgent)(agent) ? agent : null;
};
