import type { Database } from "bun:sqlite";
import type {
  AgentDelegation,
  AgentDelegationKind,
  AgentDelegationQuestion,
  AgentDelegationQuestionKind,
  AgentDelegationQuestionStatus,
  AgentDelegationStatus,
  AgentModelRole,
  DelegationLink,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentDelegationQuestionId,
  AgentId,
  AgentIssueId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import {
  ensureColumn,
  migrateLegacyDelegationTables,
} from "../../persistence/legacyDelegationMigration.ts";
import { FALLBACK_MODEL, lookupEnum, parseModelSelection } from "../rowDecoders.ts";
import { formatThreadLink } from "./agentLinks.ts";

export {
  deleteIssueRow,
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
  readIssueByKey,
  updateIssueRow,
} from "./agentIssueStore.ts";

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
}

interface QuestionRow {
  readonly id: string;
  readonly delegation_id: string;
  readonly agent_id: string | null;
  readonly child_thread_id: string;
  readonly parent_thread_id: string;
  readonly parent_turn_id: string | null;
  readonly kind: string;
  readonly question: string;
  readonly attempted: string | null;
  readonly context: string | null;
  readonly status: string;
  readonly answer: string | null;
  readonly error: string | null;
  readonly bounce_number: number;
  readonly created_at: string;
  readonly answered_at: string | null;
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
  running: "running",
  waiting_parent: "waiting_parent",
  completed: "completed",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<AgentDelegationStatus, AgentDelegationStatus>;

const QUESTION_KINDS = {
  missing_context: "missing_context",
  test_failure: "test_failure",
  unexpected_error: "unexpected_error",
  plan_conflict: "plan_conflict",
  other: "other",
} as const satisfies Record<AgentDelegationQuestionKind, AgentDelegationQuestionKind>;

const QUESTION_STATUSES = {
  pending: "pending",
  answered: "answered",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<AgentDelegationQuestionStatus, AgentDelegationQuestionStatus>;

const migratedDatabases = new WeakSet<Database>();

const DELEGATION_COLS =
  "id, agent_id, parent_thread_id, child_thread_id, key, role, kind, title, brief, model_selection_json, status, bounce_count, max_bounces, issue_id, pr_url, result_summary, parent_notified_at, created_at, completed_at";
const QUESTION_COLS =
  "id, delegation_id, agent_id, child_thread_id, parent_thread_id, parent_turn_id, kind, question, attempted, context, status, answer, error, bounce_number, created_at, answered_at";

export const ensureDelegationSchema = (db: Database): void => {
  if (migratedDatabases.has(db)) return;
  const version =
    db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
  if (version >= 1) {
    migratedDatabases.add(db);
    return;
  }
  migrateLegacyDelegationTables(db);
  ensureColumn(db, "agent_delegations", "key", "TEXT");
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_agent_delegations_parent_thread_id ON agent_delegations(parent_thread_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_delegation_questions_parent_thread ON agent_delegation_questions(parent_thread_id, status, created_at ASC);
  `);
  migratedDatabases.add(db);
};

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
  ...(row.issue_id !== null ? { issueId: AgentIssueId.make(row.issue_id) } : {}),
  ...(row.pr_url !== null ? { prUrl: row.pr_url } : {}),
  ...(row.result_summary !== null ? { resultSummary: row.result_summary } : {}),
  ...(row.parent_notified_at !== null ? { parentNotifiedAt: row.parent_notified_at } : {}),
  createdAt: row.created_at,
  ...(row.completed_at !== null ? { completedAt: row.completed_at } : {}),
});

const rowToQuestion = (row: QuestionRow): AgentDelegationQuestion => ({
  id: AgentDelegationQuestionId.make(row.id),
  delegationId: AgentDelegationId.make(row.delegation_id),
  ...(row.agent_id !== null ? { agentId: AgentId.make(row.agent_id) } : {}),
  childThreadId: ThreadId.make(row.child_thread_id),
  parentThreadId: ThreadId.make(row.parent_thread_id),
  ...(row.parent_turn_id !== null ? { parentTurnId: TurnId.make(row.parent_turn_id) } : {}),
  kind: lookupEnum(QUESTION_KINDS, row.kind) ?? "other",
  question: row.question,
  ...(row.attempted !== null ? { attempted: row.attempted } : {}),
  ...(row.context !== null ? { context: row.context } : {}),
  status: lookupEnum(QUESTION_STATUSES, row.status) ?? "pending",
  ...(row.answer !== null ? { answer: row.answer } : {}),
  ...(row.error !== null ? { error: row.error } : {}),
  bounceNumber: row.bounce_number,
  createdAt: row.created_at,
  ...(row.answered_at !== null ? { answeredAt: row.answered_at } : {}),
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
    "SELECT * FROM agent_delegations WHERE child_thread_id = ? AND status IN ('running', 'waiting_parent') ORDER BY created_at DESC LIMIT 1",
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

export const listActiveDelegationLinks = (db: Database): ReadonlyArray<DelegationLink> => {
  ensureDelegationSchema(db);
  return queryDelegations(
    db,
    "SELECT * FROM agent_delegations ORDER BY CASE WHEN status IN ('running', 'waiting_parent') THEN 0 ELSE 1 END, created_at DESC",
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

export const insertDelegation = (db: Database, d: AgentDelegation): void => {
  ensureDelegationSchema(db);
  db.prepare(
    `INSERT INTO agent_delegations (${DELEGATION_COLS.replace(", parent_notified_at", "")}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

export const listUnnotifiedSettledDelegations = (
  db: Database,
  agentId: string,
): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE agent_id = ? AND status NOT IN ('running', 'waiting_parent') AND parent_notified_at IS NULL ORDER BY completed_at ASC, created_at ASC LIMIT 10",
    agentId,
  );

export const listUnnotifiedSettledDelegationsByParentThread = (
  db: Database,
  parentThreadId: string,
): ReadonlyArray<AgentDelegation> => {
  ensureDelegationSchema(db);
  return queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE parent_thread_id = ? AND status NOT IN ('running', 'waiting_parent') AND parent_notified_at IS NULL ORDER BY completed_at ASC, created_at ASC LIMIT 10",
    parentThreadId,
  );
};

export const markDelegationsParentNotified = (
  db: Database,
  delegationIds: ReadonlyArray<string>,
  notifiedAt: string,
  turnStartedAt: string,
): void => {
  if (delegationIds.length === 0) return;
  // A follow-up sent during the turn replaces the result this turn saw, so it stays unnotified.
  db.transaction(() => {
    const stmt = db.prepare(
      "UPDATE agent_delegations SET parent_notified_at = ? WHERE id = ? AND parent_notified_at IS NULL AND completed_at <= ?",
    );
    for (const id of delegationIds) stmt.run(notifiedAt, id, turnStartedAt);
  })();
};

const rowExists = (db: Database, sql: string, param: string): boolean =>
  db.query<{ readonly present: number }, [string]>(sql).get(param) !== null;

export const hasActiveDelegations = (db: Database, parentThreadId: string): boolean =>
  rowExists(
    db,
    "SELECT 1 AS present FROM agent_delegations WHERE parent_thread_id = ? AND status IN ('running', 'waiting_parent') LIMIT 1",
    parentThreadId,
  );

export const hasUnnotifiedResults = (
  db: Database,
  owner: { readonly agentId: string } | { readonly parentThreadId: string },
): boolean => {
  const [column, id] =
    "agentId" in owner ? ["agent_id", owner.agentId] : ["parent_thread_id", owner.parentThreadId];
  return rowExists(
    db,
    `SELECT 1 AS present FROM agent_delegations WHERE ${column} = ? AND status IN ('completed', 'failed') AND parent_notified_at IS NULL LIMIT 1`,
    id,
  );
};

export const insertThreadQuestion = (db: Database, q: AgentDelegationQuestion): void => {
  ensureDelegationSchema(db);
  db.prepare(
    `INSERT INTO agent_delegation_questions (${QUESTION_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    q.id,
    q.delegationId,
    q.agentId ?? null,
    q.childThreadId,
    q.parentThreadId,
    q.parentTurnId ?? null,
    q.kind,
    q.question,
    q.attempted ?? null,
    q.context ?? null,
    q.status,
    q.answer ?? null,
    q.error ?? null,
    q.bounceNumber,
    q.createdAt,
    q.answeredAt ?? null,
  );
};

export const updateThreadQuestionRow = (db: Database, q: AgentDelegationQuestion): void => {
  db.prepare(
    "UPDATE agent_delegation_questions SET parent_turn_id = ?, status = ?, answer = ?, error = ?, answered_at = ? WHERE id = ?",
  ).run(
    q.parentTurnId ?? null,
    q.status,
    q.answer ?? null,
    q.error ?? null,
    q.answeredAt ?? null,
    q.id,
  );
};

const queryQuestions = (db: Database, sql: string, ...params: string[]) =>
  db
    .query<QuestionRow, string[]>(sql)
    .all(...params)
    .map(rowToQuestion);

const queryOneQuestion = (db: Database, sql: string, ...params: string[]) => {
  const row = db.query<QuestionRow, string[]>(sql).get(...params);
  return row ? rowToQuestion(row) : null;
};

export const readThreadQuestionById = (
  db: Database,
  questionId: string,
): AgentDelegationQuestion | null =>
  queryOneQuestion(db, "SELECT * FROM agent_delegation_questions WHERE id = ?", questionId);

export const readPendingThreadQuestionForDelegation = (
  db: Database,
  delegationId: string,
): AgentDelegationQuestion | null =>
  queryOneQuestion(
    db,
    "SELECT * FROM agent_delegation_questions WHERE delegation_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    delegationId,
  );

export const listQuestionsByDelegationId = (
  db: Database,
  delegationId: string,
): ReadonlyArray<AgentDelegationQuestion> =>
  queryQuestions(
    db,
    "SELECT * FROM agent_delegation_questions WHERE delegation_id = ? ORDER BY created_at ASC, rowid ASC",
    delegationId,
  );

export const listPendingQuestionIdsByAgent = (
  db: Database,
  agentId: string,
): ReadonlyArray<AgentDelegationQuestionId> =>
  db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM agent_delegation_questions WHERE agent_id = ? AND status = 'pending'",
    )
    .all(agentId)
    .map((row) => AgentDelegationQuestionId.make(row.id));
