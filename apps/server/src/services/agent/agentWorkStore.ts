import type { Database } from "bun:sqlite";
import type {
  AgentDelegation,
  AgentDelegationKind,
  AgentDelegationStatus,
  AgentModelRole,
  DelegationLink,
} from "@scuttle/contracts";
import { AgentDelegationId, AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import { FALLBACK_MODEL, lookupEnum, parseModelSelection } from "../rowDecoders.ts";
import { formatThreadLink } from "./agentLinks.ts";
import { ACTIVE_STATUS_SQL, ensureDelegationSchema, SLOT_STATUS_SQL } from "./delegationSchema.ts";

export {
  deleteIssueRow,
  isUntriagedGithubImport,
  listAgentWorkIssues,
  insertIssue,
  insertIssueActivity,
  issueKeyPrefix,
  listAllIssues,
  listIssueActivities,
  listIssues,
  listIssuesAssignedToAgent,
  listRecentUserIssueActivities,
  nextIssueKey,
  nextWorkKey,
  readIssueById,
  readIssueByIdOnly,
  readIssueByKey,
  updateIssueRow,
} from "./agentIssueStore.ts";

export {
  insertThreadQuestion,
  listPendingQuestionIdsByAgent,
  listQuestionsByDelegationId,
  readPendingThreadQuestionForDelegation,
  readThreadQuestionById,
  updateThreadQuestionRow,
} from "./delegationQuestionStore.ts";

export { ACTIVE_STATUS_SQL, ensureDelegationSchema } from "./delegationSchema.ts";

interface DelegationRow {
  readonly id: string;
  readonly agent_id: string | null;
  readonly parent_thread_id: string;
  readonly child_thread_id: string;
  readonly key: string | null;
  readonly role: string;
  readonly kind: string;
  readonly title: string;
  readonly brief: string;
  readonly model_selection_json: string;
  readonly status: string;
  readonly bounce_count: number;
  readonly max_bounces: number;
  readonly issue_id: string | null;
  readonly pr_url: string | null;
  readonly result_summary: string | null;
  readonly parent_notified_at: string | null;
  readonly created_at: string;
  readonly completed_at: string | null;
  readonly max_turns: number | null;
  readonly max_cost_usd: number | null;
}

const AGENT_MODEL_ROLES = {
  nano: "nano",
  small: "small",
  medium: "medium",
  large: "large",
  xlarge: "xlarge",
  max: "max",
  design: "design",
  agent: "agent",
  workhorse: "workhorse",
  review: "review",
  fast: "fast",
  panel: "panel",
  council: "council",
} as const satisfies Record<AgentModelRole, AgentModelRole>;

const DELEGATION_KINDS = {
  task: "task",
  pr: "pr",
  review: "review",
  issue: "issue",
} as const satisfies Record<AgentDelegationKind, AgentDelegationKind>;

const DELEGATION_STATUSES = {
  queued: "queued",
  running: "running",
  needs_review: "needs_review",
  waiting_parent: "waiting_parent",
  completed: "completed",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<AgentDelegationStatus, AgentDelegationStatus>;

const DELEGATION_COLS =
  "id, agent_id, parent_thread_id, child_thread_id, key, role, kind, title, brief, model_selection_json, status, bounce_count, max_bounces, issue_id, pr_url, result_summary, parent_notified_at, created_at, completed_at, max_turns, max_cost_usd";
export const formatDelegationLink = (
  d: Pick<AgentDelegation, "key" | "title" | "childThreadId">,
): string => formatThreadLink(d.key ?? d.title, d.childThreadId);

export const formatDelegationMention = (
  d: Pick<AgentDelegation, "key" | "title" | "childThreadId">,
): string => (d.key ? `${formatDelegationLink(d)} ${d.title}` : formatDelegationLink(d));

const rowToDelegation = (row: DelegationRow): AgentDelegation => ({
  id: AgentDelegationId.make(row.id),
  ...(row.agent_id !== null ? { agentId: AgentId.make(row.agent_id) } : {}),
  parentThreadId: ThreadId.make(row.parent_thread_id),
  childThreadId: ThreadId.make(row.child_thread_id),
  ...(row.key !== null ? { key: row.key } : {}),
  link: formatThreadLink(row.key ?? row.title, row.child_thread_id),
  role: lookupEnum(AGENT_MODEL_ROLES, row.role) ?? "workhorse",
  kind: lookupEnum(DELEGATION_KINDS, row.kind) ?? "task",
  title: row.title,
  brief: row.brief,
  modelSelection: parseModelSelection(row.model_selection_json, FALLBACK_MODEL),
  status: lookupEnum(DELEGATION_STATUSES, row.status) ?? "running",
  bounceCount: row.bounce_count ?? 0,
  maxBounces: row.max_bounces ?? 3,
  ...(row.max_turns !== null || row.max_cost_usd !== null
    ? { budget: { maxTurns: row.max_turns, maxCostUsd: row.max_cost_usd } }
    : {}),
  ...(row.issue_id !== null ? { issueId: AgentIssueId.make(row.issue_id) } : {}),
  ...(row.pr_url !== null ? { prUrl: row.pr_url } : {}),
  ...(row.result_summary !== null ? { resultSummary: row.result_summary } : {}),
  ...(row.parent_notified_at !== null ? { parentNotifiedAt: row.parent_notified_at } : {}),
  createdAt: row.created_at,
  ...(row.completed_at !== null ? { completedAt: row.completed_at } : {}),
});

const queryDelegations = (db: Database, sql: string, ...params: (string | number)[]) =>
  db
    .query<DelegationRow, (string | number)[]>(sql)
    .all(...params)
    .map(rowToDelegation);

const queryOneDelegation = (db: Database, sql: string, ...params: string[]) => {
  const row = db.query<DelegationRow, string[]>(sql).get(...params);
  return row ? rowToDelegation(row) : null;
};

export const listDelegations = (
  db: Database,
  agentId: string,
  limit = 50,
): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?",
    agentId,
    limit,
  );

export const listDelegationsByParentThread = (
  db: Database,
  parentThreadId: string,
  limit = 50,
): ReadonlyArray<AgentDelegation> => {
  ensureDelegationSchema(db);
  return queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE parent_thread_id = ? ORDER BY created_at DESC LIMIT ?",
    parentThreadId,
    limit,
  );
};

export const readDelegationById = (
  db: Database,
  agentId: string,
  delegationId: string,
): AgentDelegation | null =>
  queryOneDelegation(
    db,
    "SELECT * FROM agent_delegations WHERE id = ? AND agent_id = ?",
    delegationId,
    agentId,
  );

export const readDelegationByDelegationId = (
  db: Database,
  delegationId: string,
): AgentDelegation | null =>
  queryOneDelegation(db, "SELECT * FROM agent_delegations WHERE id = ?", delegationId);

export const readActiveDelegationByChildThread = (
  db: Database,
  childThreadId: string,
): AgentDelegation | null =>
  queryOneDelegation(
    db,
    `SELECT * FROM agent_delegations WHERE child_thread_id = ? AND status IN ${ACTIVE_STATUS_SQL} ORDER BY created_at DESC LIMIT 1`,
    childThreadId,
  );

export const readDelegationByChildThreadId = (
  db: Database,
  childThreadId: string,
): AgentDelegation | null =>
  queryOneDelegation(
    db,
    "SELECT * FROM agent_delegations WHERE child_thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    childThreadId,
  );

export const listActiveDelegations = (db: Database): ReadonlyArray<AgentDelegation> =>
  queryDelegations(db, `SELECT * FROM agent_delegations WHERE status IN ${ACTIVE_STATUS_SQL}`);

/** Workers a restart left to resume, oldest first. */
export const listQueuedDelegations = (db: Database): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE status = 'queued' ORDER BY created_at ASC",
  );

export const countActiveDelegations = (db: Database): number =>
  db
    .query<{ readonly total: number }, []>(
      `SELECT COUNT(*) AS total FROM agent_delegations WHERE status IN ${SLOT_STATUS_SQL}`,
    )
    .get()?.total ?? 0;

export const listDelegationsByKey = (db: Database, key: string): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE UPPER(key) = ? ORDER BY created_at DESC",
    key.toUpperCase(),
  );

export const listDelegationsByIssue = (
  db: Database,
  issueId: string,
): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE issue_id = ? ORDER BY created_at DESC",
    issueId,
  );

export const listActiveDelegationLinks = (db: Database): ReadonlyArray<DelegationLink> => {
  ensureDelegationSchema(db);
  return queryDelegations(
    db,
    `SELECT * FROM agent_delegations ORDER BY CASE WHEN status IN ${ACTIVE_STATUS_SQL} THEN 0 ELSE 1 END, created_at DESC`,
  ).map((del) => ({
    delegationId: del.id,
    parentThreadId: del.parentThreadId,
    childThreadId: del.childThreadId,
    status: del.status,
    ...(del.key !== undefined ? { key: del.key } : {}),
    title: del.title,
    role: del.role,
    providerId: del.modelSelection.providerId,
    model: del.modelSelection.model,
  }));
};

export const readAgentIdForThread = (db: Database, threadId: string): string | null => {
  const primary = db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM agents WHERE primary_thread_id = ? LIMIT 1",
    )
    .get(threadId);
  if (primary) return primary.id;
  return (
    db
      .query<{ readonly agent_id: string | null }, [string]>(
        "SELECT agent_id FROM agent_delegations WHERE child_thread_id = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(threadId)?.agent_id ?? null
  );
};

/** Workers that share a batch report to their parent together, once the last one settles. */
export const insertDelegation = (db: Database, d: AgentDelegation, batchId?: string): void => {
  ensureDelegationSchema(db);
  db.prepare(
    `INSERT INTO agent_delegations (${DELEGATION_COLS.replace(", parent_notified_at", "")}, batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    d.id,
    d.agentId ?? null,
    d.parentThreadId,
    d.childThreadId,
    d.key ?? null,
    d.role,
    d.kind,
    d.title,
    d.brief,
    JSON.stringify(d.modelSelection),
    d.status,
    d.bounceCount,
    d.maxBounces,
    d.issueId ?? null,
    d.prUrl ?? null,
    d.resultSummary ?? null,
    d.createdAt,
    d.completedAt ?? null,
    d.budget?.maxTurns ?? null,
    d.budget?.maxCostUsd ?? null,
    batchId ?? null,
  );
};

export const updateDelegationRow = (db: Database, d: AgentDelegation): void => {
  db.prepare(
    "UPDATE agent_delegations SET status = ?, bounce_count = ?, max_bounces = ?, pr_url = ?, result_summary = ?, completed_at = ? WHERE id = ?",
  ).run(
    d.status,
    d.bounceCount,
    d.maxBounces,
    d.prUrl ?? null,
    d.resultSummary ?? null,
    d.completedAt ?? null,
    d.id,
  );
};

// A worker's own sub-workers report to that worker, not to the agent.
const AGENT_LEVEL =
  "agent_id = ? AND parent_thread_id NOT IN (SELECT w.child_thread_id FROM agent_delegations w WHERE w.agent_id = agent_delegations.agent_id)";

const PARENT_LEVEL = "parent_thread_id = ?";

// A result is due once its worker, and every worker in its batch, has left active.
const DUE_RESULT = `status NOT IN ${ACTIVE_STATUS_SQL} AND parent_notified_at IS NULL AND NOT EXISTS (
  SELECT 1 FROM agent_delegations b
  WHERE b.batch_id = agent_delegations.batch_id AND b.status IN ${ACTIVE_STATUS_SQL})`;

// A batch reports as a whole, so the limit counts it by its first result and then takes the rest.
const listDueResults = (db: Database, scope: string, id: string): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    `WITH due AS (SELECT * FROM agent_delegations WHERE ${scope} AND ${DUE_RESULT}),
          first AS (SELECT id, batch_id FROM due ORDER BY completed_at ASC, created_at ASC LIMIT 10)
     SELECT * FROM due
     WHERE id IN (SELECT id FROM first) OR batch_id IN (SELECT batch_id FROM first)
     ORDER BY completed_at ASC, created_at ASC`,
    id,
  );

export const listUnnotifiedSettledDelegations = (
  db: Database,
  agentId: string,
): ReadonlyArray<AgentDelegation> => listDueResults(db, AGENT_LEVEL, agentId);

export const listUnnotifiedSettledDelegationsByParentThread = (
  db: Database,
  parentThreadId: string,
): ReadonlyArray<AgentDelegation> => {
  ensureDelegationSchema(db);
  return listDueResults(db, PARENT_LEVEL, parentThreadId);
};

export interface SeenResult {
  readonly delegationId: string;
  readonly completedAt: string | null;
}

/** Marks the results a turn showed. One that a follow-up replaced during the turn stays due. */
export const markDelegationsParentNotified = (
  db: Database,
  results: ReadonlyArray<SeenResult>,
  notifiedAt: string,
): void => {
  if (results.length === 0) return;
  db.transaction(() => {
    const stmt = db.prepare(
      "UPDATE agent_delegations SET parent_notified_at = ? WHERE id = ? AND parent_notified_at IS NULL AND completed_at IS ?",
    );
    for (const { delegationId, completedAt } of results)
      stmt.run(notifiedAt, delegationId, completedAt);
  })();
};

const rowExists = (db: Database, sql: string, param: string): boolean =>
  db.query<{ readonly present: number }, [string]>(sql).get(param) !== null;

export const hasActiveDelegations = (db: Database, parentThreadId: string): boolean =>
  rowExists(
    db,
    `SELECT 1 AS present FROM agent_delegations WHERE parent_thread_id = ? AND status IN ${ACTIVE_STATUS_SQL} LIMIT 1`,
    parentThreadId,
  );

export type ResultOwner = { readonly agentId: string } | { readonly parentThreadId: string };

const hasDueResult = (db: Database, owner: ResultOwner, condition: string): boolean => {
  const [scope, id] =
    "agentId" in owner ? [AGENT_LEVEL, owner.agentId] : [PARENT_LEVEL, owner.parentThreadId];
  return rowExists(
    db,
    `SELECT 1 AS present FROM agent_delegations WHERE ${scope} AND ${DUE_RESULT} AND ${condition} LIMIT 1`,
    id,
  );
};

/** True when a due result should wake its parent. A worker canceled on purpose reports quietly. */
export const hasUnnotifiedResults = (db: Database, owner: ResultOwner): boolean =>
  hasDueResult(db, owner, "(status != 'canceled' OR interrupted_at IS NOT NULL)");

export const hasUnnotifiedCancel = (db: Database, owner: ResultOwner): boolean =>
  hasDueResult(db, owner, "status = 'canceled'");
