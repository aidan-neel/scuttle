import type { Database } from "bun:sqlite";
import {
  formatModelSelection,
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierScope,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const decodeLines = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const NOT_SET = "not set";

const formatSeats = (seats: ReadonlyArray<ModelSelection> | undefined): string =>
  seats && seats.length > 0 ? seats.map(formatModelSelection).join(", ") : "0 seats";

const formatSize = (selection: ModelSelection | undefined): string =>
  selection ? formatModelSelection(selection) : NOT_SET;

const sameSelections = (
  a: ReadonlyArray<ModelSelection> | undefined,
  b: ReadonlyArray<ModelSelection> | undefined,
): boolean => formatSeats(a) === formatSeats(b);

/** One "tier: old -> new" line per tier that differs between two configs of the same scope. */
export const diffModelTierConfig = (
  before: ModelTierConfig,
  after: ModelTierConfig,
): ReadonlyArray<string> => {
  const lines: string[] = [];
  if (before.budget !== after.budget)
    lines.push(`budget: ${before.budget ?? NOT_SET} -> ${after.budget ?? NOT_SET}`);
  for (const size of MODEL_TIER_SIZES) {
    const [from, to] = [formatSize(before[size]), formatSize(after[size])];
    if (from !== to) lines.push(`${size}: ${from} -> ${to}`);
  }
  for (const role of ["panel", "council"] as const) {
    if (!sameSelections(before[role], after[role]))
      lines.push(`${role}: ${formatSeats(before[role])} -> ${formatSeats(after[role])}`);
  }
  return lines;
};

export const recordModelStackChange = (
  db: Database,
  scope: ModelTierScope["kind"],
  targetId: string | null,
  lines: ReadonlyArray<string>,
): void => {
  if (lines.length === 0) return;
  db.prepare(
    "INSERT INTO model_stack_changes (scope_kind, target_id, lines_json, created_at) VALUES (?, ?, ?, ?)",
  ).run(scope, targetId, JSON.stringify(lines), new Date().toISOString());
};

interface ChangeRow {
  readonly seq: number;
  readonly scope_kind: string;
  readonly lines_json: string;
}

interface ModelStackNotice {
  readonly text: string;
  /** The newest change the notice covers. Marking it seen skips every change up to here. */
  readonly throughSeq: number;
}

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  global: "Global",
  project: "This project",
  agent: "This agent",
};

/** The model stack changes this agent has not been told about, newest last. `null` when none. */
export const readPendingModelStackNotice = (
  db: Database,
  agent: { readonly id: string; readonly projectId: string; readonly createdAt: string },
): ModelStackNotice | null => {
  const rows = db
    .query<ChangeRow, [string, string, string, string]>(
      `SELECT seq, scope_kind, lines_json FROM model_stack_changes
       WHERE seq > COALESCE((SELECT seen_seq FROM agent_model_stack_seen WHERE agent_id = ?), 0)
         AND created_at >= ?
         AND (scope_kind = 'global'
           OR (scope_kind = 'project' AND target_id = ?)
           OR (scope_kind = 'agent' AND target_id = ?))
       ORDER BY seq`,
    )
    .all(agent.id, agent.createdAt, agent.projectId, agent.id);
  const last = rows.at(-1);
  if (!last) return null;
  const lines = rows.flatMap((row) => [
    `${SCOPE_LABELS[row.scope_kind] ?? row.scope_kind}:`,
    ...decodeLines(row.lines_json).map((line) => `- ${line}`),
  ]);
  return {
    text: [
      "<scuttle_model_stack_changes>",
      "The user changed the model stack since your last turn (old -> new):",
      ...lines,
      "</scuttle_model_stack_changes>",
    ].join("\n"),
    throughSeq: last.seq,
  };
};

export const markModelStackSeen = (db: Database, agentId: string, throughSeq: number): void => {
  db.prepare(
    `INSERT INTO agent_model_stack_seen (agent_id, seen_seq) VALUES (?, ?)
     ON CONFLICT(agent_id) DO UPDATE SET seen_seq = MAX(seen_seq, excluded.seen_seq)`,
  ).run(agentId, throughSeq);
};
