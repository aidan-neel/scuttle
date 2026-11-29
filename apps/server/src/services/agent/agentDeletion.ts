import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";

export interface AgentFootprint {
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly delegationIds: ReadonlyArray<string>;
}

const OWNED_THREADS_SQL = `
  WITH RECURSIVE owned(id) AS (
    SELECT ?1
    UNION SELECT child_thread_id FROM agent_delegations WHERE agent_id = ?2
    UNION SELECT d.child_thread_id FROM agent_delegations d JOIN owned o ON d.parent_thread_id = o.id
  )
  SELECT id FROM owned WHERE id <> ?1
`;

const placeholders = (values: ReadonlyArray<string>): string => values.map(() => "?").join(", ");

export const collectAgentFootprint = (
  db: Database,
  agentId: string,
  primaryThreadId: string,
): AgentFootprint => {
  const workerIds = db
    .query<{ readonly id: string }, [string, string]>(OWNED_THREADS_SQL)
    .all(primaryThreadId, agentId)
    .map((row) => ThreadId.make(row.id));
  const threadIds = [...workerIds, ThreadId.make(primaryThreadId)];
  const delegationIds = db
    .query<{ readonly id: string }, string[]>(
      `SELECT id FROM agent_delegations
       WHERE agent_id = ? OR child_thread_id IN (${placeholders(threadIds)})`,
    )
    .all(agentId, ...threadIds)
    .map((row) => row.id);
  return { threadIds, delegationIds };
};

export const purgeAgentRecords = (
  db: Database,
  agentId: string,
  footprint: AgentFootprint,
): void => {
  db.transaction(() => {
    db.query(
      `DELETE FROM scheduled_tasks WHERE thread_id IN (${placeholders(footprint.threadIds)})`,
    ).run(...footprint.threadIds);
    db.query("DELETE FROM model_tier_configs WHERE scope_kind = 'agent' AND target_id = ?").run(
      agentId,
    );
    db.query(
      "UPDATE agent_issues SET assignee_kind = 'unassigned', assignee_agent_id = NULL WHERE assignee_agent_id = ?",
    ).run(agentId);
    db.query(
      "UPDATE agent_issue_activities SET actor_agent_id = NULL WHERE actor_agent_id = ?",
    ).run(agentId);
    db.query("DELETE FROM agent_memories_fts WHERE agent_id = ?").run(agentId);
    db.query(
      "UPDATE projects SET agent_removed = 1 WHERE id = (SELECT project_id FROM agents WHERE id = ?)",
    ).run(agentId);
    db.query("DELETE FROM agents WHERE id = ?").run(agentId);
  })();
};

export const finishAgentThreadCleanup = (
  db: Database,
  footprint: AgentFootprint,
): ReadonlyArray<ThreadId> =>
  db.transaction(() => {
    const removeThread = db.prepare("DELETE FROM threads WHERE id = ? RETURNING id");
    const swept = footprint.threadIds.filter((id) => removeThread.get(id) !== null);
    db.query(
      `UPDATE model_performance_runs SET thread_id = NULL, turn_id = NULL
       WHERE thread_id IN (${placeholders(footprint.threadIds)})`,
    ).run(...footprint.threadIds);
    if (footprint.delegationIds.length > 0) {
      db.query(
        `UPDATE model_performance_runs SET delegation_id = NULL
         WHERE delegation_id IN (${placeholders(footprint.delegationIds)})`,
      ).run(...footprint.delegationIds);
    }
    return swept;
  })();
