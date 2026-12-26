import type { Database } from "bun:sqlite";
import {
  type Agent,
  AgentModelStack,
  type CloudAgent,
  type CloudThread,
  type CloudThreadDetailResponse,
  EnvironmentHandoff,
  InteractionMode,
  type Project,
  RuntimeMode,
  TurnStatus,
} from "@scuttle/contracts";
import { resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { writeScratchpad } from "../services/agent/agentScratchpadStore.ts";
import {
  insertAgent,
  readAgentById,
  readAgentByPrimaryThreadId,
  updateAgentRow,
} from "../services/agent/agentStore.ts";
import {
  insertEnvironmentHandoff,
  listEnvironmentHandoffs,
} from "../services/environment/environmentHandoffStore.ts";
import { FALLBACK_MODEL, parseModelSelection } from "../services/rowDecoders.ts";
import { insertThreadRow, readThreadById, updateThreadRow } from "../services/threadStore.ts";

export const bindingVersion = (db: Database, table: "agents" | "threads", id: string) =>
  db
    .query<{ binding_version: number }, [string]>(
      `SELECT binding_version FROM ${table} WHERE id = ?`,
    )
    .get(id)?.binding_version ?? 0;

export const applyThreadMetadata = (db: Database, t: CloudThread) => {
  if (!readThreadById(db, t.id)) return null;
  db.query(
    `UPDATE threads
     SET title=?, settled_at=?, pinned_at=?, archived_at=?, unread_at=?, updated_at=?
     WHERE id=?`,
  ).run(t.title, t.settledAt, t.pinnedAt, t.archivedAt, t.unreadAt, t.updatedAt, t.id);

  return readThreadById(db, t.id);
};

export const applyAgentMetadata = (db: Database, a: CloudAgent) => {
  if (!readAgentById(db, a.id)) return null;
  db.query(
    "UPDATE agents SET name=?, purpose=?, pinned=?, needs_attention=?, updated_at=? WHERE id=?",
  ).run(a.name, a.purpose, a.pinned ? 1 : 0, a.needsAttention ? 1 : 0, a.updatedAt, a.id);

  return readAgentById(db, a.id);
};

export const removeLocalThread = (db: Database, id: string) => {
  const existing = readThreadById(db, id);
  if (!existing) return null;
  const running = db
    .query<{ readonly present: number }, [string]>(
      "SELECT 1 AS present FROM turns WHERE thread_id = ? AND status = 'running' LIMIT 1",
    )
    .get(id);
  if (running) return null;
  db.query("DELETE FROM threads WHERE id = ?").run(id);

  return existing;
};

export const removeLocalAgent = (db: Database, id: string) => {
  const existing = readAgentById(db, id);
  if (!existing) return null;
  db.query("DELETE FROM agents WHERE id = ?").run(id);

  return existing;
};

export const fenceThread = (db: Database, thread: CloudThread) => {
  // An orchestrator stays on its machine, so an older client can't move it from there.
  if (readAgentByPrimaryThreadId(db, thread.id)?.kind === "orchestrator") return null;
  const result = db
    .query(`UPDATE threads SET environment_id=?,environment_name=?,binding_version=?,
    remote_thread_id=?,pending_environment_at=NULL,pending_environment_id=NULL,pending_environment_name=NULL,
    pending_environment_request_id=NULL WHERE id=? AND binding_version < ?`)
    .run(
      thread.environmentId,
      thread.environmentName,
      thread.bindingVersion,
      thread.id,
      thread.id,
      thread.bindingVersion,
    );

  return result.changes ? readThreadById(db, thread.id) : null;
};

const restoreHistory = (db: Database, { thread, turns }: CloudThreadDetailResponse) => {
  const insert = db.query(`INSERT INTO turns
    (id,thread_id,seq,user_message,assistant_message,final_report,status,error,model_selection_json,
     usage_json,cost_usd,started_at,completed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);

  for (const t of turns) {
    if (t.threadId !== thread.id || !Schema.is(TurnStatus)(t.status) || t.status === "running")
      continue;
    insert.run(
      t.turnId,
      thread.id,
      t.seq,
      t.userMessage,
      t.assistantMessage,
      t.finalReport,
      t.status,
      t.errorMessage,
      JSON.stringify(t.modelSelection),
      t.usage ? JSON.stringify(t.usage) : null,
      t.costUsd ?? 0,
      t.createdAt,
      t.completedAt,
    );
  }

  const known = new Set(listEnvironmentHandoffs(db, thread.id).map((h) => h.id));
  const hasTurn = db.query("SELECT 1 FROM turns WHERE id=? AND thread_id=?");
  for (const raw of thread.handoffs) {
    const parsed = Schema.decodeUnknownOption(EnvironmentHandoff)(raw);
    if (parsed._tag === "None") continue;
    const h = parsed.value;
    if (h.threadId !== thread.id || known.has(h.id)) continue;

    const afterTurnId =
      h.afterTurnId && hasTurn.get(h.afterTurnId, thread.id) ? h.afterTurnId : null;
    insertEnvironmentHandoff(db, { ...h, afterTurnId });
    known.add(h.id);
  }
};

const summary = ({ thread, turns }: CloudThreadDetailResponse, lastSummary: string | null) => {
  const history = turns
    .filter((t) => t.threadId === thread.id && t.status !== "running")
    .map((t) =>
      [t.userMessage, t.finalReport || t.assistantMessage || t.errorMessage]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");

  const previous = thread.activeSummary || lastSummary;
  if (!history || previous?.endsWith(history)) return previous;

  const combined = previous ? `${previous}\n\n${history}` : history;

  return combined.slice(-16384);
};

export const materializeCloudThread = (
  db: Database,
  detail: CloudThreadDetailResponse,
  project: Project,
  lastSummary: string | null = null,
) => {
  const { thread: t } = detail;
  if (bindingVersion(db, "threads", t.id) >= t.bindingVersion) return null;

  const existing = readThreadById(db, t.id);
  const input = {
    id: ThreadId.make(t.id),
    projectId: project.id,
    projectName: project.name,
    title: t.title,
    runtime: "local" as const,
    branch: t.branch || project.defaultBranch,
    cwd: project.path,
    modelSelection: parseModelSelection(JSON.stringify(t.modelSelection), FALLBACK_MODEL),
    runtimeMode: Schema.is(RuntimeMode)(t.runtimeMode)
      ? t.runtimeMode
      : ("approval-required" as const),
    interactionMode: Schema.is(InteractionMode)(t.interactionMode)
      ? t.interactionMode
      : ("default" as const),
  };
  if (existing) {
    updateThreadRow(db, {
      ...input,
      activeRuntime: null,
      worktreePath: null,
      providerSessionId: null,
      compactAtTokens: null,
      now: t.updatedAt,
    });
  } else {
    insertThreadRow(db, { ...input, status: { kind: "idle" }, now: t.createdAt });
  }

  db.query(`UPDATE threads SET project_id=?, project_name=?, environment_id=NULL,environment_name=NULL,
    remote_thread_id=NULL,binding_version=?,status_json='{"kind":"idle"}',session_epoch=session_epoch+1,
    last_context_hash=NULL,active_summary=?,settled_at=?,pinned_at=?,archived_at=?,unread_at=?,updated_at=?
    WHERE id=?`).run(
    project.id,
    project.name,
    t.bindingVersion,
    summary(detail, lastSummary),
    t.settledAt,
    t.pinnedAt,
    t.archivedAt,
    t.unreadAt,
    t.updatedAt,
    t.id,
  );
  restoreHistory(db, detail);

  return readThreadById(db, t.id);
};

const restoreItems = (db: Database, agent: CloudAgent) => {
  const { id, scratchpad } = agent;
  if (scratchpad)
    writeScratchpad(db, id, { content: scratchpad.content, mode: "replace" }, scratchpad.updatedAt);

  const memory =
    db.query(`INSERT INTO agent_memories (id,agent_id,category,title,content,pinned,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,content=excluded.content,
    pinned=excluded.pinned,updated_at=excluded.updated_at,superseded_at=NULL WHERE agent_id=excluded.agent_id`);
  for (const m of agent.memories) {
    if (m.deletedAt) db.query("DELETE FROM agent_memories WHERE id=? AND agent_id=?").run(m.id, id);
    else
      memory.run(
        m.id,
        id,
        m.kind,
        m.content.split("\n", 1)[0]?.slice(0, 160) || m.kind,
        m.content,
        Number(m.pinned),
        m.createdAt,
        m.updatedAt,
      );
  }

  const issue =
    db.query(`INSERT INTO agent_issues (id,agent_id,key,title,description,state,priority,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,
    state=excluded.state,priority=excluded.priority,updated_at=excluded.updated_at WHERE agent_id=excluded.agent_id`);
  for (const i of agent.issues) {
    if (i.deletedAt) db.query("DELETE FROM agent_issues WHERE id=? AND agent_id=?").run(i.id, id);
    else
      issue.run(
        i.id,
        id,
        i.key,
        i.title,
        i.description,
        i.state,
        i.priority,
        i.updatedAt,
        i.updatedAt,
      );
  }
};

export const materializeCloudAgent = (db: Database, a: CloudAgent, project: Project) => {
  const previous = readAgentById(db, a.id);
  const stack = Schema.decodeUnknownOption(AgentModelStack)(a.modelStack);
  const agent: Agent = {
    id: AgentId.make(a.id),
    kind: previous?.kind ?? (a.isDefault === true ? "orchestrator" : "lead"),
    projectId: project.id,
    projectName: project.name,
    projectPath: project.path,
    primaryThreadId: ThreadId.make(a.primaryThreadId),
    name: a.name,
    purpose: a.purpose,
    avatar: resolveBotAvatar(a.identiconStyle, a.id),
    instructionsMd: a.instructionsMd,
    useGlobalContext: a.useGlobalContext,
    runtime: a.runtime === "worktree" ? "worktree" : "local",
    modelSelection: parseModelSelection(JSON.stringify(a.modelSelection), FALLBACK_MODEL),
    modelStack: stack._tag === "Some" ? stack.value : {},
    ...(a.checkInIntervalMinutes === null
      ? {}
      : { checkInIntervalMinutes: a.checkInIntervalMinutes }),
    ...(a.lastCheckInAt === null ? {} : { lastCheckInAt: a.lastCheckInAt }),
    ...(a.lastSummary === null ? {} : { lastSummary: a.lastSummary }),
    pinned: a.pinned,
    needsAttention: a.needsAttention,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };

  if (previous) updateAgentRow(db, agent);
  else insertAgent(db, agent);
  db.query("UPDATE agents SET project_id=?,binding_version=? WHERE id=?").run(
    project.id,
    a.bindingVersion,
    a.id,
  );
  restoreItems(db, a);

  return agent;
};

export const primaryThread = (a: CloudAgent): CloudThread => ({
  id: a.primaryThreadId,
  agentId: a.id,
  title: a.name,
  runtime: a.runtime,
  branch: null,
  cloudProjectId: a.cloudProjectId,
  projectName: a.projectName,
  environmentId: a.environmentId,
  environmentName: a.environmentName,
  cwd: a.cwd,
  bindingVersion: a.bindingVersion,
  modelSelection: a.modelSelection,
  runtimeMode: "approval-required",
  interactionMode: "default",
  status: "idle",
  settledAt: null,
  activeSummary: a.lastSummary,
  pinnedAt: null,
  archivedAt: null,
  unreadAt: null,
  handoffs: [],
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
  deletedAt: null,
});
