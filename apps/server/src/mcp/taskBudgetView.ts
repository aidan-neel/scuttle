import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";
import { readWorkerUsage } from "../services/agent/agentBudget.ts";
import { readDelegationByDelegationId } from "../services/agent/agentWorkStore.ts";

export interface TaskBudgetView {
  readonly maxTurns: number | null;
  readonly usedTurns: number;
  readonly maxCostUsd: number | null;
  readonly spentUsd: number;
}

export interface TaskApprovalView {
  readonly title: string;
  readonly command?: string | undefined;
  readonly requestedAt: string;
}

/** What a worker may still spend, so a parent can see a budget stop coming. */
export const describeTaskBudget = (
  db: Database,
  delegationId: string,
  childThreadId: string,
): TaskBudgetView | undefined => {
  const budget = readDelegationByDelegationId(db, delegationId)?.budget;
  if (budget === undefined) return undefined;
  const usage = readWorkerUsage(db, ThreadId.make(childThreadId));
  return {
    maxTurns: budget.maxTurns,
    usedTurns: usage.steps,
    maxCostUsd: budget.maxCostUsd,
    spentUsd: Math.round(usage.costUsd * 100) / 100,
  };
};

/** Permission prompts the worker waits on. Only the user answers them, in the parent's thread. */
export const listTaskApprovals = (
  db: Database,
  childThreadId: string,
): ReadonlyArray<TaskApprovalView> =>
  db
    .query<
      { readonly title: string; readonly command: string | null; readonly created_at: string },
      [string]
    >(
      "SELECT title, command, created_at FROM approvals WHERE thread_id = ? AND status = 'pending' ORDER BY created_at ASC",
    )
    .all(childThreadId)
    .map((row) => ({
      title: row.title,
      ...(row.command !== null ? { command: row.command } : {}),
      requestedAt: row.created_at,
    }));
