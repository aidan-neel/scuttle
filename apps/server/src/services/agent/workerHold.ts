import type { Database } from "bun:sqlite";
import type { ThreadId } from "@scuttle/shared/ids";
import { isSamePr } from "../prWatch/prPolling.ts";

/**
 * A finished worker whose result Scuttle still checks. It stays `running`, so its parent keeps
 * waiting, but it runs nothing. A newer turn on its thread ends the hold.
 */
export const HELD_SQL = `(held_turn_id IS NOT NULL AND status = 'running' AND NOT EXISTS (
  SELECT 1 FROM turns newer WHERE newer.thread_id = agent_delegations.child_thread_id
    AND newer.seq > (SELECT seq FROM turns held WHERE held.id = agent_delegations.held_turn_id)))`;

export const countHeldWorkers = (db: Database): number =>
  db
    .query<{ readonly total: number }, []>(
      `SELECT COUNT(*) AS total FROM agent_delegations WHERE environment_id IS NULL AND ${HELD_SQL}`,
    )
    .get()?.total ?? 0;

export const isHeld = (db: Database, delegationId: string): boolean =>
  db
    .query<{ readonly present: number }, [string]>(
      `SELECT 1 AS present FROM agent_delegations WHERE id = ? AND ${HELD_SQL}`,
    )
    .get(delegationId) !== null;

export const isHeldForTurn = (db: Database, delegationId: string, turnId: string): boolean =>
  db
    .query<{ readonly present: number }, [string, string]>(
      `SELECT 1 AS present FROM agent_delegations
       WHERE id = ? AND held_turn_id = ? AND status = 'running'`,
    )
    .get(delegationId, turnId) !== null;

export const holdWorker = (db: Database, delegationId: string, turnId: string): void => {
  db.query("UPDATE agent_delegations SET held_turn_id = ? WHERE id = ?").run(turnId, delegationId);
};

/** True while a held worker's own result will tell this thread how the PR's checks ended. */
export const isPrHeldForThread = (db: Database, threadId: ThreadId, prUrl: string): boolean =>
  db
    .query<{ readonly pr_url: string }, [string, string]>(
      `SELECT pr_url FROM agent_delegations
       WHERE (parent_thread_id = ? OR child_thread_id = ?) AND pr_url IS NOT NULL AND ${HELD_SQL}`,
    )
    .all(threadId, threadId)
    .some((row) => isSamePr(row.pr_url, prUrl));
