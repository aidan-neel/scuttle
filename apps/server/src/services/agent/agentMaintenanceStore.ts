import type { Database } from "bun:sqlite";
import { AgentDelegationId, PrWatchId, ScheduledTaskId, ThreadId } from "@scuttle/shared/ids";
import { ensureDelegationSchema } from "./agentWorkStore.ts";
import { oweWakeup } from "./owedWakeupStore.ts";

export const MAX_RESTART_RESUMES = 3;

export const RESTART_ERROR = "Server restarted while running";

export interface RecoveredDelegations {
  readonly queued: ReadonlyArray<AgentDelegationId>;
  readonly canceled: ReadonlyArray<AgentDelegationId>;
  readonly settle: ReadonlyArray<AgentDelegationId>;
}

interface StaleDelegationRow {
  readonly id: string;
  readonly parent_thread_id: string;
  readonly child_thread_id: string;
  readonly status: string;
}

interface LatestTurnRow {
  readonly status: string;
  readonly error: string | null;
}

const isNonRestartSettledTurn = (turn: LatestTurnRow | null): boolean =>
  turn !== null &&
  (turn.status === "completed" ||
    turn.status === "failed" ||
    (turn.status === "interrupted" && turn.error !== RESTART_ERROR));

const readLatestWorkerTurn = (db: Database, threadId: string): LatestTurnRow | null =>
  db
    .query<LatestTurnRow, [string]>(
      `SELECT t.status, t.error FROM turns t
       WHERE t.thread_id = ?
         AND t.origin != 'bounce'
         AND NOT (
           t.origin = 'system'
           AND EXISTS (
             SELECT 1 FROM agent_delegation_questions q
             WHERE q.parent_thread_id = t.thread_id AND q.parent_turn_id = t.id
           )
         )
       ORDER BY t.seq DESC
       LIMIT 1`,
    )
    .get(threadId);

export const recoverStaleDelegations = (db: Database): RecoveredDelegations => {
  ensureDelegationSchema(db);
  const hasActiveDelegations =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM agent_delegations WHERE environment_id IS NULL AND status IN ('running', 'waiting_parent', 'queued') LIMIT 1",
      )
      .get() !== null;
  const hasPendingQuestions =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM agent_delegation_questions WHERE status = 'pending' AND delegation_id IN (SELECT id FROM agent_delegations WHERE environment_id IS NULL) LIMIT 1",
      )
      .get() !== null;
  if (!hasActiveDelegations && !hasPendingQuestions) {
    return { queued: [], canceled: [], settle: [] };
  }
  const now = new Date().toISOString();
  const queued: AgentDelegationId[] = [];
  const canceled: AgentDelegationId[] = [];
  const settle: AgentDelegationId[] = [];
  db.transaction(() => {
    if (hasActiveDelegations) {
      const candidates = db
        .query<StaleDelegationRow, []>(
          `SELECT id, parent_thread_id, child_thread_id, status
           FROM agent_delegations
           WHERE environment_id IS NULL
             AND status IN ('running', 'waiting_parent', 'queued')
             AND NOT EXISTS (
               SELECT 1 FROM turns t
               WHERE t.thread_id = agent_delegations.child_thread_id AND t.status = 'running'
             )`,
        )
        .all();
      const countRestarts = db.query<{ readonly count: number }, [string, string]>(
        "SELECT COUNT(*) AS count FROM turns WHERE thread_id = ? AND error = ?",
      );
      const restoreRunning = db.prepare(
        "UPDATE agent_delegations SET status = 'running' WHERE id = ?",
      );
      const markCanceled = db.prepare(
        `UPDATE agent_delegations
         SET status = 'canceled',
             result_summary = COALESCE(result_summary, 'Interrupted by server restarts too many times to resume.'),
             completed_at = COALESCE(completed_at, ?1),
             interrupted_at = ?1
         WHERE id = ?2`,
      );
      const markQueued = db.prepare(
        "UPDATE agent_delegations SET status = 'queued', interrupted_at = ?1 WHERE id = ?2",
      );

      for (const row of candidates) {
        const latestTurn = readLatestWorkerTurn(db, row.child_thread_id);
        if (isNonRestartSettledTurn(latestTurn)) {
          if (row.status !== "running") restoreRunning.run(row.id);
          settle.push(AgentDelegationId.make(row.id));
          continue;
        }
        if (row.status === "queued") continue;
        const restarts = countRestarts.get(row.child_thread_id, RESTART_ERROR)?.count ?? 0;
        if (restarts > MAX_RESTART_RESUMES) {
          markCanceled.run(now, row.id);
          oweWakeup(db, ThreadId.make(row.parent_thread_id));
          canceled.push(AgentDelegationId.make(row.id));
        } else {
          markQueued.run(now, row.id);
          queued.push(AgentDelegationId.make(row.id));
        }
      }
    }
    if (hasPendingQuestions) {
      db.prepare(
        `UPDATE agent_delegation_questions SET status = 'canceled', error = COALESCE(error, 'Interrupted before parent answered'), answered_at = COALESCE(answered_at, ?)
         WHERE status = 'pending' AND delegation_id IN (SELECT id FROM agent_delegations WHERE environment_id IS NULL) AND (NOT EXISTS (SELECT 1 FROM agent_delegations d WHERE d.id = agent_delegation_questions.delegation_id AND d.status = 'waiting_parent') OR NOT EXISTS (SELECT 1 FROM turns t WHERE t.thread_id = agent_delegation_questions.child_thread_id AND t.status = 'running'))`,
      ).run(now);
    }
  })();
  return { queued, canceled, settle };
};

interface AgentOwnedWork {
  readonly childThreadIds: ReadonlyArray<ThreadId>;
  readonly delegationIds: ReadonlyArray<AgentDelegationId>;
  readonly scheduledTaskIds: ReadonlyArray<ScheduledTaskId>;
  readonly prWatches: ReadonlyArray<{ readonly id: PrWatchId; readonly threadId: ThreadId }>;
}

const OWNED_THREADS_CTE = `
  WITH RECURSIVE owned(id) AS (
    SELECT ?1
    UNION SELECT child_thread_id FROM agent_delegations WHERE agent_id = ?2
    UNION SELECT d.child_thread_id FROM agent_delegations d JOIN owned o ON d.parent_thread_id = o.id
  )`;

const placeholders = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

export const collectAgentOwnedWork = (
  db: Database,
  agentId: string,
  primaryThreadId: string,
): AgentOwnedWork => {
  ensureDelegationSchema(db);
  const threadIds = db
    .query<{ readonly id: string }, [string, string]>(
      `${OWNED_THREADS_CTE}
       SELECT id FROM owned
       WHERE id NOT IN (SELECT primary_thread_id FROM agents WHERE id != ?2)`,
    )
    .all(primaryThreadId, agentId)
    .map((row) => row.id);
  const inThreads = placeholders(threadIds.length);
  const delegationIds = db
    .query<{ readonly id: string }, string[]>(
      `SELECT id FROM agent_delegations
       WHERE agent_id = ? OR parent_thread_id IN (${inThreads}) OR child_thread_id IN (${inThreads})`,
    )
    .all(agentId, ...threadIds, ...threadIds)
    .map((row) => AgentDelegationId.make(row.id));
  const scheduledTaskIds = db
    .query<{ readonly id: string }, string[]>(
      `SELECT id FROM scheduled_tasks WHERE thread_id IN (${inThreads})`,
    )
    .all(...threadIds)
    .map((row) => ScheduledTaskId.make(row.id));
  const prWatches = db
    .query<{ readonly id: string; readonly thread_id: string }, string[]>(
      `SELECT id, thread_id FROM pr_watches WHERE thread_id IN (${inThreads})`,
    )
    .all(...threadIds)
    .map((row) => ({ id: PrWatchId.make(row.id), threadId: ThreadId.make(row.thread_id) }));
  return {
    childThreadIds: threadIds.filter((id) => id !== primaryThreadId).map((id) => ThreadId.make(id)),
    delegationIds,
    scheduledTaskIds,
    prWatches,
  };
};

export const purgeAgentRows = (db: Database, agentId: string, work: AgentOwnedWork): void => {
  const inDelegations = placeholders(work.delegationIds.length);
  db.transaction(() => {
    db.prepare(
      `DELETE FROM agent_delegation_questions WHERE agent_id = ? OR delegation_id IN (${inDelegations})`,
    ).run(agentId, ...work.delegationIds);
    db.prepare(`DELETE FROM agent_delegations WHERE agent_id = ? OR id IN (${inDelegations})`).run(
      agentId,
      ...work.delegationIds,
    );
    db.prepare(
      `DELETE FROM scheduled_tasks WHERE id IN (${placeholders(work.scheduledTaskIds.length)})`,
    ).run(...work.scheduledTaskIds);
    db.prepare(`DELETE FROM pr_watches WHERE id IN (${placeholders(work.prWatches.length)})`).run(
      ...work.prWatches.map((watch) => watch.id),
    );
    db.prepare(
      "UPDATE agent_issues SET assignee_kind = 'unassigned', assignee_agent_id = NULL WHERE assignee_agent_id = ? AND agent_id != ?",
    ).run(agentId, agentId);
    for (const table of [
      "agent_issue_activities",
      "agent_issues",
      "agent_memories",
      "agent_checkins",
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE agent_id = ?`).run(agentId);
    }
    for (const table of ["model_tier_configs", "model_stack_edits"]) {
      db.prepare(`DELETE FROM ${table} WHERE scope_kind = 'agent' AND target_id = ?`).run(agentId);
    }
    db.prepare(
      `UPDATE projects SET agent_removed = 1
       WHERE id = (SELECT project_id FROM agents WHERE id = ?1)
         AND NOT EXISTS (SELECT 1 FROM agents WHERE project_id = projects.id AND id != ?1)`,
    ).run(agentId);
    db.query(
      "UPDATE threads SET captain_thread_id=NULL WHERE captain_thread_id IN (SELECT thread_id FROM thread_captains WHERE legacy_agent_id=?)",
    ).run(agentId);
    db.query("DELETE FROM thread_captains WHERE legacy_agent_id=?").run(agentId);
    db.prepare("DELETE FROM agents WHERE id = ?").run(agentId);
  })();
};

const ORPHAN_CLEANUP_SQL = [
  "DELETE FROM agent_delegation_questions WHERE agent_id IS NOT NULL AND agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM agent_delegations WHERE agent_id IS NOT NULL AND agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM agent_issue_activities WHERE agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM agent_issues WHERE agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM agent_memories_fts WHERE rowid NOT IN (SELECT rowid FROM agent_memories WHERE superseded_at IS NULL AND agent_id IN (SELECT id FROM agents))",
  "DELETE FROM agent_memories WHERE agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM agent_checkins WHERE agent_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM model_tier_configs WHERE scope_kind = 'agent' AND target_id NOT IN (SELECT id FROM agents)",
  "DELETE FROM model_stack_edits WHERE scope_kind = 'agent' AND target_id NOT IN (SELECT id FROM agents)",
];

export const purgeOrphanedAgentRows = (db: Database): number => {
  ensureDelegationSchema(db);
  let removed = 0;
  db.transaction(() => {
    for (const sql of ORPHAN_CLEANUP_SQL) removed += db.query(sql).run().changes;
  })();
  return removed;
};
