import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentCheckIn,
  AgentModelStack,
  type UpdateAgentInput,
} from "@scuttle/contracts";
import { encodeBotAvatar, resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentCheckInId, AgentId, ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  FALLBACK_MODEL,
  THREAD_RUNTIMES,
  lookupEnum,
  parseModelSelection,
  safeJsonParse,
} from "../rowDecoders.ts";
import { type EnvironmentColumns, readEnvironmentBinding } from "../environment/environmentRows.ts";
import { defaultMasterInstructionsMd } from "./agentPrompts.ts";
import { upgradeStoredInstructions } from "./storedInstructions.ts";
import { ACTIVE_STATUS_SQL } from "./delegationSchema.ts";

export {
  deleteMemoryRow,
  findActiveMemoryByNormalizedTitle,
  insertMemory,
  listMemories,
  normalizeMemoryTitle,
  readMemoryById,
  recordMemoryAccess,
  searchMemories,
  updateMemoryRow,
} from "./agentMemoryStore.ts";

interface AgentJoinRow extends EnvironmentColumns {
  readonly id: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly project_path: string;
  readonly name: string;
  readonly identicon_style: string | null;
  readonly purpose: string;
  readonly primary_thread_id: string;
  readonly runtime: string;
  readonly model_selection_json: string;
  readonly model_stack_json: string;
  readonly instructions_md: string;
  readonly is_default?: number | null;
  readonly use_global_context?: number | null;
  readonly check_in_interval_minutes: number | null;
  readonly last_check_in_at: string | null;
  readonly last_summary: string | null;
  readonly pinned: number;
  readonly needs_attention: number;
  readonly active_delegation_count?: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface CheckInRow {
  readonly id: string;
  readonly agent_id: string;
  readonly summary: string;
  readonly active_delegations: number;
  readonly open_prs: number;
  readonly open_issues: number;
  readonly created_at: string;
}

const decodeModelStack = Schema.decodeUnknownOption(AgentModelStack);

const normalizeModelStack = (raw: unknown): unknown => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  const entries = Object.entries(raw);
  const hasAgent = entries.some(([key]) => key === "agent");
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (key === "captain") {
      if (!hasAgent) normalized.agent = value;
      continue;
    }
    normalized[key] = value;
  }
  return normalized;
};

const parseModelStack = (raw: string): AgentModelStack => {
  if (raw === "{}") return {};
  const stackOpt = decodeModelStack(normalizeModelStack(safeJsonParse(raw)));
  return stackOpt._tag === "Some" ? stackOpt.value : {};
};

const rowToAgent = (row: AgentJoinRow): Agent => {
  const environment = readEnvironmentBinding(row);
  return {
    id: AgentId.make(row.id),
    ...(row.is_default === 1 ? { isDefault: true } : {}),
    projectId: ProjectId.make(row.project_id),
    projectName: row.project_name,
    projectPath: row.project_path,
    name: row.name,
    avatar: resolveBotAvatar(row.identicon_style, row.id),
    purpose: row.purpose,
    primaryThreadId: ThreadId.make(row.primary_thread_id),
    runtime: lookupEnum(THREAD_RUNTIMES, row.runtime) ?? "local",
    modelSelection: parseModelSelection(row.model_selection_json, FALLBACK_MODEL),
    modelStack: parseModelStack(row.model_stack_json),
    instructionsMd: upgradeStoredInstructions(row.instructions_md, {
      isDefault: row.is_default === 1,
      name: row.name,
      projectName: row.project_name,
      projectPath: row.project_path,
    }),
    useGlobalContext: row.use_global_context !== 0,
    ...omitUndefined({
      checkInIntervalMinutes: row.check_in_interval_minutes ?? undefined,
      lastCheckInAt: row.last_check_in_at ?? undefined,
      lastSummary: row.last_summary ?? undefined,
    }),
    pinned: row.pinned === 1,
    needsAttention: row.needs_attention === 1,
    ...(typeof row.active_delegation_count === "number" && row.active_delegation_count > 0
      ? { activeDelegationCount: row.active_delegation_count }
      : {}),
    ...(environment === null ? {} : { environment }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const rowToCheckIn = (row: CheckInRow): AgentCheckIn => ({
  id: AgentCheckInId.make(row.id),
  agentId: AgentId.make(row.agent_id),
  summary: row.summary,
  activeDelegations: row.active_delegations,
  openPrs: row.open_prs,
  openIssues: row.open_issues,
  createdAt: row.created_at,
});

const AGENT_SELECT_SINGLE = `
  SELECT a.*, p.name AS project_name, p.path AS project_path,
         pt.environment_id AS environment_id, pt.environment_name AS environment_name,
         (SELECT COUNT(*) FROM agent_delegations d
          WHERE d.agent_id = a.id AND d.status IN ${ACTIVE_STATUS_SQL}) AS active_delegation_count
  FROM agents a
  JOIN projects p ON p.id = a.project_id
  LEFT JOIN threads pt ON pt.id = a.primary_thread_id
`;

const AGENT_LIST_SELECT = `
  SELECT a.*, p.name AS project_name, p.path AS project_path,
         pt.environment_id AS environment_id, pt.environment_name AS environment_name,
         COALESCE(dc.active_delegation_count, 0) AS active_delegation_count
  FROM agents a
  JOIN projects p ON p.id = a.project_id
  LEFT JOIN threads pt ON pt.id = a.primary_thread_id
  LEFT JOIN (
    SELECT agent_id, COUNT(*) AS active_delegation_count
    FROM agent_delegations
    WHERE status IN ${ACTIVE_STATUS_SQL}
    GROUP BY agent_id
  ) dc ON dc.agent_id = a.id
`;

export const listAgents = (db: Database): ReadonlyArray<Agent> =>
  db
    .query<AgentJoinRow, []>(
      `${AGENT_LIST_SELECT} ORDER BY a.is_default DESC, a.pinned DESC, a.needs_attention DESC, a.updated_at DESC`,
    )
    .all()
    .map(rowToAgent);

export const readDefaultAgent = (db: Database): Agent | null => {
  const row = db
    .query<AgentJoinRow, []>(`${AGENT_SELECT_SINGLE} WHERE a.is_default = 1 LIMIT 1`)
    .get();
  return row ? rowToAgent(row) : null;
};

export const readAgentById = (db: Database, agentId: string): Agent | null => {
  const row = db
    .query<AgentJoinRow, [string]>(`${AGENT_SELECT_SINGLE} WHERE a.id = ?`)
    .get(agentId);
  return row ? rowToAgent(row) : null;
};

export const readAgentByPrimaryThreadId = (db: Database, threadId: string): Agent | null => {
  const row = db
    .query<AgentJoinRow, [string]>(`${AGENT_SELECT_SINGLE} WHERE a.primary_thread_id = ?`)
    .get(threadId);
  return row ? rowToAgent(row) : null;
};

export const listProjectsMissingAgents = (
  db: Database,
): ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly default_branch: string;
}> =>
  db
    .query<
      {
        readonly id: string;
        readonly name: string;
        readonly path: string;
        readonly default_branch: string;
      },
      []
    >(
      `SELECT p.id, p.name, p.path, p.default_branch
       FROM projects p
       WHERE p.agent_removed = 0
         AND p.is_scratch = 0
         AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.project_id = p.id)`,
    )
    .all();

export const insertAgent = (db: Database, agent: Agent): void => {
  db.prepare(
    `INSERT INTO agents
       (id, is_default, project_id, name, identicon_style, purpose, primary_thread_id, runtime, model_selection_json, model_stack_json,
        instructions_md, use_global_context, check_in_interval_minutes, last_check_in_at, last_summary, pinned, needs_attention, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    agent.id,
    agent.isDefault ? 1 : 0,
    agent.projectId,
    agent.name,
    agent.avatar === undefined ? null : encodeBotAvatar(agent.avatar),
    agent.purpose,
    agent.primaryThreadId,
    agent.runtime,
    JSON.stringify(agent.modelSelection),
    JSON.stringify(agent.modelStack),
    agent.instructionsMd,
    agent.useGlobalContext ? 1 : 0,
    agent.checkInIntervalMinutes ?? null,
    agent.lastCheckInAt ?? null,
    agent.lastSummary ?? null,
    agent.pinned ? 1 : 0,
    agent.needsAttention ? 1 : 0,
    agent.createdAt,
    agent.updatedAt,
  );
  db.prepare("UPDATE projects SET agent_removed = 0 WHERE id = ?").run(agent.projectId);
};

export const updateAgentRow = (db: Database, agent: Agent): void => {
  db.prepare(
    `UPDATE agents
     SET name = ?, identicon_style = ?, purpose = ?, runtime = ?, model_selection_json = ?, model_stack_json = ?,
         instructions_md = ?, use_global_context = ?, check_in_interval_minutes = ?, last_check_in_at = ?, last_summary = ?,
         pinned = ?, needs_attention = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    agent.name,
    agent.avatar === undefined ? null : encodeBotAvatar(agent.avatar),
    agent.purpose,
    agent.runtime,
    JSON.stringify(agent.modelSelection),
    JSON.stringify(agent.modelStack),
    agent.instructionsMd,
    agent.useGlobalContext ? 1 : 0,
    agent.checkInIntervalMinutes ?? null,
    agent.lastCheckInAt ?? null,
    agent.lastSummary ?? null,
    agent.pinned ? 1 : 0,
    agent.needsAttention ? 1 : 0,
    agent.updatedAt,
    agent.id,
  );
};

export const updateAgentCheckInMeta = (
  db: Database,
  agentId: string,
  meta: {
    readonly lastCheckInAt: string;
    readonly lastSummary: string;
    readonly updatedAt: string;
  },
): void => {
  db.prepare(
    `UPDATE agents
     SET last_check_in_at = ?, last_summary = ?, updated_at = ?
     WHERE id = ?`,
  ).run(meta.lastCheckInAt, meta.lastSummary, meta.updatedAt, agentId);
};

export const listCheckIns = (
  db: Database,
  agentId: string,
  limit = 25,
): ReadonlyArray<AgentCheckIn> =>
  db
    .query<CheckInRow, [string, number]>(
      "SELECT * FROM agent_checkins WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(agentId, limit)
    .map(rowToCheckIn);

export const insertCheckIn = (db: Database, checkIn: AgentCheckIn): void => {
  db.prepare(
    `INSERT INTO agent_checkins
       (id, agent_id, summary, active_delegations, open_prs, open_issues, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    checkIn.id,
    checkIn.agentId,
    checkIn.summary,
    checkIn.activeDelegations,
    checkIn.openPrs,
    checkIn.openIssues,
    checkIn.createdAt,
  );
};

export const buildUpdatedAgent = (existing: Agent, input: UpdateAgentInput): Agent => {
  const nextInterval =
    input.checkInIntervalMinutes === undefined
      ? existing.checkInIntervalMinutes
      : input.checkInIntervalMinutes === null
        ? undefined
        : input.checkInIntervalMinutes;
  const nextName = input.name?.trim() || existing.name;
  const renameMaster =
    existing.isDefault &&
    nextName !== existing.name &&
    existing.instructionsMd === defaultMasterInstructionsMd(existing.name);
  const nextAvatar = input.avatar ?? existing.avatar;
  return {
    id: existing.id,
    ...(existing.isDefault ? { isDefault: true } : {}),
    projectId: existing.projectId,
    projectName: existing.projectName,
    projectPath: existing.projectPath,
    name: nextName,
    ...omitUndefined({ avatar: nextAvatar }),
    purpose: input.purpose !== undefined ? input.purpose : existing.purpose,
    primaryThreadId: existing.primaryThreadId,
    runtime: input.runtime ?? existing.runtime,
    modelSelection: input.modelSelection ?? existing.modelSelection,
    modelStack: input.modelStack ?? existing.modelStack,
    instructionsMd:
      input.instructionsMd ??
      (renameMaster ? defaultMasterInstructionsMd(nextName) : existing.instructionsMd),
    useGlobalContext: input.useGlobalContext ?? existing.useGlobalContext ?? true,
    ...omitUndefined({
      checkInIntervalMinutes: nextInterval,
      lastCheckInAt: existing.lastCheckInAt,
      lastSummary: existing.lastSummary,
    }),
    pinned: input.pinned ?? existing.pinned,
    needsAttention: input.needsAttention ?? existing.needsAttention,
    ...omitUndefined({ activeDelegationCount: existing.activeDelegationCount }),
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
};
