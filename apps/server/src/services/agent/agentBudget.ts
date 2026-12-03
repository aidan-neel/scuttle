import type { Database } from "bun:sqlite";
import type { DelegationBudget } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import type { CrewLimits } from "../../serverLimits.ts";
import { crewRoot } from "./agentCrew.ts";

export interface WorkerUsage {
  /** Tool-call steps across every run of the worker, the way max_turns counts model turns. */
  readonly steps: number;
  readonly costUsd: number;
}

const tighter = (requested: number | undefined, ceiling: number | null): number | null => {
  if (requested === undefined) return ceiling;
  return ceiling === null ? requested : Math.min(requested, ceiling);
};

/** A worker may ask for less than the server allows, never more. */
export const resolveWorkerBudget = (
  requested: { readonly maxTurns?: number; readonly maxCostUsd?: number },
  limits: CrewLimits,
): DelegationBudget => ({
  maxTurns: tighter(requested.maxTurns, limits.workerMaxTurns),
  maxCostUsd: tighter(requested.maxCostUsd, limits.workerMaxCostUsd),
});

const dollars = (value: number) => `$${value.toFixed(2)}`;

/** Why the worker may not start another run, or null while it has budget left. */
export const exhaustedBudget = (
  budget: DelegationBudget | undefined,
  usage: WorkerUsage,
): string | null => {
  if (budget?.maxTurns != null && usage.steps >= budget.maxTurns)
    return `it used its budget of ${budget.maxTurns} turns (${usage.steps} tool-call steps)`;
  if (budget?.maxCostUsd != null && usage.costUsd >= budget.maxCostUsd)
    return `it spent ${dollars(usage.costUsd)} of its ${dollars(budget.maxCostUsd)} budget`;
  return null;
};

/** Why a running worker must stop now. Cost lands only when a run ends, so only steps count here. */
export const overrunBudget = (
  budget: DelegationBudget | undefined,
  usage: WorkerUsage,
): string | null =>
  budget?.maxTurns != null && usage.steps > budget.maxTurns
    ? `it went past its budget of ${budget.maxTurns} turns (tool-call steps)`
    : null;

export const readWorkerUsage = (db: Database, threadId: ThreadId): WorkerUsage => ({
  steps:
    db
      .query<{ readonly total: number }, [string]>(
        "SELECT COUNT(*) AS total FROM activities WHERE thread_id = ? AND kind NOT IN ('thinking', 'compaction')",
      )
      .get(threadId)?.total ?? 0,
  costUsd:
    db
      .query<{ readonly total: number }, [string]>(
        "SELECT COALESCE(SUM(cost_usd), 0) AS total FROM turns WHERE thread_id = ?",
      )
      .get(threadId)?.total ?? 0,
});

/** When the crew's current request began: the root's latest turn from the user. */
export const readRequestStart = (db: Database, rootThreadId: ThreadId): string =>
  db
    .query<{ readonly started_at: string }, [string]>(
      "SELECT started_at FROM turns WHERE thread_id = ? AND origin = 'user' ORDER BY started_at DESC LIMIT 1",
    )
    .get(rootThreadId)?.started_at ?? "";

/** Dollars spent by every worker, at any depth, started since the crew's current request. */
export const readCrewSpend = (db: Database, threadId: ThreadId): number => {
  const root = crewRoot(db, threadId);
  return (
    db
      .query<{ readonly total: number }, [string, string]>(
        `WITH RECURSIVE crew(id) AS (
           SELECT child_thread_id FROM agent_delegations WHERE parent_thread_id = ?1 AND created_at >= ?2
           UNION SELECT d.child_thread_id FROM agent_delegations d JOIN crew c ON d.parent_thread_id = c.id
         )
         SELECT COALESCE(SUM(cost_usd), 0) AS total FROM turns WHERE thread_id IN (SELECT id FROM crew)`,
      )
      .get(root, readRequestStart(db, root))?.total ?? 0
  );
};

/** Why the crew may not start or resume another worker run, or null under its cap. */
export const exhaustedCrewBudget = (
  db: Database,
  threadId: ThreadId,
  limits: Pick<CrewLimits, "crewMaxCostUsd">,
): string | null => {
  if (limits.crewMaxCostUsd === null) return null;
  const spent = readCrewSpend(db, threadId);
  return spent >= limits.crewMaxCostUsd
    ? `the workers for this request spent ${dollars(spent)} of the ${dollars(limits.crewMaxCostUsd)} crew cap. Finish with what you have, or ask the user; they can raise SCUTTLE_CREW_MAX_COST_USD and restart Scuttle`
    : null;
};
