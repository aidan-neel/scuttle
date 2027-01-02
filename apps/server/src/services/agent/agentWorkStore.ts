import { captainOf } from "../captain/captainError.ts";
import { queueDetails } from "./workerQueueStore.ts";
import { omitUndefined } from "@scuttle/shared/object";
import { AgentModelRole, RemoteWorkerRef, RemoteSyncState } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { Database } from "bun:sqlite";
import type {
  AgentDelegation,
  AgentDelegationKind,
  AgentDelegationStatus,
  DelegationLink,
} from "@scuttle/contracts";
import { AgentDelegationId, AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import { FALLBACK_MODEL, lookupEnum, parseModelSelection } from "../rowDecoders.ts";
import { decodeModelFallback } from "./modelFallbackStore.ts";
import { decodeWorktreeStart } from "./workerWorktreeStore.ts";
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
  readonly worktree_start_json: string | null;
  readonly environment_id: string | null;
  readonly environment_name: string | null;
  readonly remote_thread_id: string | null;
  readonly remote_delegation_id: string | null;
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
  readonly model_fallback_json: string | null;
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

const isModelRole = Schema.is(AgentModelRole);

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
  "id, agent_id, parent_thread_id, child_thread_id, key, role, kind, title, brief, model_selection_json, status, bounce_count, max_bounces, issue_id, pr_url, result_summary, parent_notified_at, created_at, completed_at";
export const formatDelegationLink = (
  d: Pick<AgentDelegation, "key" | "title" | "childThreadId">,
): string => formatThreadLink(d.key ?? d.title, d.childThreadId);

export const formatDelegationMention = (
  d: Pick<AgentDelegation, "key" | "title" | "childThreadId">,
): string => (d.key ? `${formatDelegationLink(d)} ${d.title}` : formatDelegationLink(d));

const decodeRemote = Schema.decodeUnknownSync(RemoteWorkerRef);
const decodeSync = Schema.decodeUnknownSync(Schema.fromJsonString(RemoteSyncState));

const remoteRef = (db: Database, row: DelegationRow) => {
  if (!row.environment_id) return undefined;
  const mirror = db
    .query<{ sync_json: string }, [string]>(
      "SELECT sync_json FROM remote_delegation_mirror WHERE delegation_id = ?",
    )
    .get(row.id);

  return decodeRemote({
    environment: { id: row.environment_id, name: row.environment_name ?? row.environment_id },
    threadId: row.remote_thread_id,
    delegationId: row.remote_delegation_id,
    sync: mirror
      ? decodeSync(mirror.sync_json)
      : {
          kind: "stale",
          at: null,
          reason: "offline",
          message: "Waiting for the first remote snapshot.",
        },
  });
};

const rowToDelegation = (db: Database, row: DelegationRow): AgentDelegation => ({
  ...(row.status === "queued" ? queueDetails(db, row.id) : {}),
  ...omitUndefined({ remote: remoteRef(db, row) }),
  id: AgentDelegationId.make(row.id),
  ...(row.agent_id !== null ? { agentId: AgentId.make(row.agent_id) } : {}),
  parentThreadId: ThreadId.make(row.parent_thread_id),
  childThreadId: ThreadId.make(row.child_thread_id),
  ...(row.key !== null ? { key: row.key } : {}),
  link: formatThreadLink(row.key ?? row.title, row.child_thread_id),
  role: isModelRole(row.role) ? row.role : "workhorse",
  kind: lookupEnum(DELEGATION_KINDS, row.kind) ?? "task",
  title: row.title,
  brief: row.brief,
  modelSelection: parseModelSelection(row.model_selection_json, FALLBACK_MODEL),
  ...(row.model_fallback_json
    ? { modelFallback: decodeModelFallback(row.model_fallback_json) }
    : {}),
  starting:
    row.status === "running" &&
    !!row.worktree_start_json &&
    decodeWorktreeStart(row.worktree_start_json).kind === "preparing",
  status: lookupEnum(DELEGATION_STATUSES, row.status) ?? "running",
  bounceCount: row.bounce_count ?? 0,
  maxBounces: row.max_bounces ?? 3,
  ...(row.issue_id !== null ? { issueId: AgentIssueId.make(row.issue_id) } : {}),
  ...omitUndefined({
    prUrl: row.pr_url ?? undefined,
    resultSummary: row.result_summary ?? undefined,
    parentNotifiedAt: row.parent_notified_at ?? undefined,
  }),
  createdAt: row.created_at,
  ...(row.completed_at !== null ? { completedAt: row.completed_at } : {}),
});

const queryDelegations = (db: Database, sql: string, ...params: (string | number)[]) =>
  db
    .query<DelegationRow, (string | number)[]>(sql)
    .all(...params)
    .map((row) => rowToDelegation(db, row));

const queryOneDelegation = (db: Database, sql: string, ...params: string[]) => {
  const row = db.query<DelegationRow, string[]>(sql).get(...params);
  return row ? rowToDelegation(db, row) : null;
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

/** Every queued or running worker of a thread, or of an agent and its crew, oldest first. */
export const listActiveWorkers = (
  db: Database,
  scope: { readonly parentThreadId: string; readonly agentId?: string | undefined },
): ReadonlyArray<AgentDelegation> => {
  ensureDelegationSchema(db);
  return queryDelegations(
    db,
    `SELECT * FROM agent_delegations WHERE (parent_thread_id = ? OR agent_id = ?)
     AND status IN ${ACTIVE_STATUS_SQL} ORDER BY created_at, rowid`,
    scope.parentThreadId,
    scope.agentId ?? "",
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

export const listQueuedDelegations = (db: Database): ReadonlyArray<AgentDelegation> =>
  queryDelegations(
    db,
    "SELECT * FROM agent_delegations WHERE environment_id IS NULL AND status = 'queued' ORDER BY rowid",
  );

export const countActiveDelegations = (db: Database): number =>
  db
    .query<{ readonly total: number }, []>(
      `SELECT COUNT(*) AS total FROM agent_delegations WHERE environment_id IS NULL AND status IN ${SLOT_STATUS_SQL}`,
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
    starting: del.starting,
    ...omitUndefined({ queue: del.queue, key: del.key, remote: del.remote }),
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
    `INSERT INTO agent_delegations (${DELEGATION_COLS.replace(", parent_notified_at", "")}, batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    batchId ?? null,
  );
  const owner = captainOf(db, d.parentThreadId);
  if (owner)
    db.query("UPDATE threads SET captain_thread_id=? WHERE id=? AND captain_thread_id IS NULL").run(
      owner,
      d.childThreadId,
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
  "agent_id = ? AND parent_thread_id = (SELECT primary_thread_id FROM agents WHERE id = agent_delegations.agent_id)";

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
          first AS (SELECT id, batch_id FROM due ORDER BY completed_at ASC, created_at ASC, id ASC LIMIT 10)
     SELECT * FROM due
     WHERE id IN (SELECT id FROM first) OR batch_id IN (SELECT batch_id FROM first)
     ORDER BY completed_at ASC, created_at ASC, id ASC`,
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

type ResultOwner = { readonly agentId: string } | { readonly parentThreadId: string };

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
