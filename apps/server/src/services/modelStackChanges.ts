import type { Database } from "bun:sqlite";
import * as Schema from "effect/Schema";
import {
  collapseModelStackEdits,
  formatModelStackNotice,
  ModelStackEdit,
} from "./modelStackDiff.ts";

const decodeEdit = Schema.decodeUnknownSync(Schema.fromJsonString(ModelStackEdit));

export const recordModelStackEdit = (
  db: Database,
  edit: ModelStackEdit,
  targetId: string | null,
): void => {
  const scopeKind = edit.kind === "enabled" ? "global" : edit.scope;
  db.prepare(
    "INSERT INTO model_stack_edits (scope_kind, target_id, edit_json, created_at) VALUES (?, ?, ?, ?)",
  ).run(scopeKind, targetId, JSON.stringify(edit), new Date().toISOString());
};

interface EditRow {
  readonly seq: number;
  readonly edit_json: string;
}

interface ModelStackNotice {
  readonly text: string;
  /** The newest edit the notice covers. Marking it seen skips every edit up to here. */
  readonly throughSeq: number;
}

/**
 * The net model stack change since this agent last saw the stack, or `null` when the edits
 * cancel out or there are none.
 */
export const readPendingModelStackNotice = (
  db: Database,
  agent: { readonly id: string; readonly projectId: string; readonly createdAt: string },
): ModelStackNotice | null => {
  const rows = db
    .query<EditRow, [string, string, string, string]>(
      `SELECT seq, edit_json FROM model_stack_edits
       WHERE seq > COALESCE((SELECT seen_seq FROM agent_model_stack_cursors WHERE agent_id = ?), 0)
         AND created_at >= ?
         AND (scope_kind = 'global'
           OR (scope_kind = 'project' AND target_id = ?)
           OR (scope_kind = 'agent' AND target_id = ?))
       ORDER BY seq`,
    )
    .all(agent.id, agent.createdAt, agent.projectId, agent.id);
  const last = rows.at(-1);
  if (!last) return null;

  const sections = collapseModelStackEdits(rows.map((row) => decodeEdit(row.edit_json)));
  if (sections.length === 0) return null;

  return { text: formatModelStackNotice(sections), throughSeq: last.seq };
};

export const markModelStackSeen = (db: Database, agentId: string, throughSeq: number): void => {
  db.prepare(
    `INSERT INTO agent_model_stack_cursors (agent_id, seen_seq) VALUES (?, ?)
     ON CONFLICT(agent_id) DO UPDATE SET seen_seq = MAX(seen_seq, excluded.seen_seq)`,
  ).run(agentId, throughSeq);
};

/**
 * The net global and project model stack change since this thread last saw the stack, or `null`
 * when there is none. Used by threads that have no agent of their own.
 */
export const readPendingThreadModelStackNotice = (
  db: Database,
  thread: { readonly id: string; readonly projectId: string; readonly createdAt: string },
): ModelStackNotice | null => {
  const rows = db
    .query<EditRow, [string, string, string]>(
      `SELECT seq, edit_json FROM model_stack_edits
       WHERE seq > COALESCE((SELECT seen_seq FROM thread_model_stack_cursors WHERE thread_id = ?), 0)
         AND created_at >= ?
         AND (scope_kind = 'global'
           OR (scope_kind = 'project' AND target_id = ?))
       ORDER BY seq`,
    )
    .all(thread.id, thread.createdAt, thread.projectId);
  const last = rows.at(-1);
  if (!last) return null;

  const sections = collapseModelStackEdits(rows.map((row) => decodeEdit(row.edit_json)));
  if (sections.length === 0) return null;

  return { text: formatModelStackNotice(sections), throughSeq: last.seq };
};

export const markThreadModelStackSeen = (
  db: Database,
  threadId: string,
  throughSeq: number,
): void => {
  db.prepare(
    `INSERT INTO thread_model_stack_cursors (thread_id, seen_seq) VALUES (?, ?)
     ON CONFLICT(thread_id) DO UPDATE SET seen_seq = MAX(seen_seq, excluded.seen_seq)`,
  ).run(threadId, throughSeq);
};
