import { activeWorkers, finishTriage } from "./triage.ts";
import type { Database } from "bun:sqlite";
import type { ScheduledTask, ScheduledTaskRun, TurnStatus } from "@scuttle/contracts";
import {
  decodeTriage,
  rowToRun,
  rowToTask,
  type ScheduledTaskRow,
  type ScheduledTaskRunRow,
} from "./taskHelpers.ts";

export interface RunOutcome {
  readonly status: "completed" | "failed";
  readonly error: string | null;
  readonly completedAt: string;
}

export interface FinishedRun {
  readonly run: ScheduledTaskRun;
  readonly task: ScheduledTask | null;
}

interface TurnState {
  readonly status: TurnStatus;
  readonly error: string | null;
  readonly completedAt: string | null;
}

const RESTARTED = "Scuttle restarted before this run finished.";
const THREAD_DELETED = "The thread was deleted before this run finished.";

export const turnOutcome = (turn: TurnState, now: string): RunOutcome | null => {
  const completedAt = turn.completedAt ?? now;
  switch (turn.status) {
    case "running":
      return null;
    case "completed":
      return { status: "completed", error: null, completedAt };
    case "failed":
      return { status: "failed", error: turn.error ?? "The turn failed.", completedAt };
    case "interrupted":
      return {
        status: "failed",
        error: turn.error ?? "The turn was stopped before it finished.",
        completedAt,
      };
  }
};

const readTurnState = (db: Database, turnId: string): TurnState | null => {
  const row = db
    .query<{ status: TurnStatus; error: string | null; completed_at: string | null }, [string]>(
      "SELECT status, error, completed_at FROM turns WHERE id = ?",
    )
    .get(turnId);
  return row ? { status: row.status, error: row.error, completedAt: row.completed_at } : null;
};

export const finishRun = (db: Database, runId: string, outcome: RunOutcome): FinishedRun | null => {
  const pending = db
    .query<ScheduledTaskRunRow, [string]>(
      "SELECT * FROM scheduled_task_runs WHERE id=? AND status='running' AND triage_json IS NOT NULL",
    )
    .get(runId);
  if (pending && finishTriage(db, pending, outcome.error) && outcome.status === "completed")
    outcome = {
      ...outcome,
      status: "failed",
      error: "Some issues failed or had no reported outcome.",
    };
  const run = db
    .query<ScheduledTaskRunRow, [string, string | null, string, string]>(
      "UPDATE scheduled_task_runs SET status = ?, error = ?, completed_at = ? WHERE id = ? AND status = 'running' RETURNING *",
    )
    .get(outcome.status, outcome.error, outcome.completedAt, runId);
  if (!run) return null;

  const task = db
    .query<ScheduledTaskRow, [string, string | null, string, string, string]>(
      "UPDATE scheduled_tasks SET last_status = ?, last_error = ?, updated_at = ? WHERE id = ? AND last_run_at = ? RETURNING *",
    )
    .get(outcome.status, outcome.error, outcome.completedAt, run.task_id, run.started_at);

  return { run: rowToRun(run), task: task ? rowToTask(task) : null };
};

export const attachRunTurn = (
  db: Database,
  runId: string,
  threadId: string,
  turnId: string,
  now: string,
): FinishedRun => {
  const row = db
    .query<ScheduledTaskRunRow, [string, string, string]>(
      "UPDATE scheduled_task_runs SET thread_id = ?, turn_id = ? WHERE id = ? RETURNING *",
    )
    .get(threadId, turnId, runId);
  const turn = readTurnState(db, turnId);
  const outcome = turn ? turnOutcome(turn, now) : null;
  const finished = outcome ? finishRun(db, runId, outcome) : null;
  return finished ?? { run: rowToRun(row!), task: null };
};

const runningRuns = (db: Database, where: string, ...params: string[]) =>
  db
    .query<ScheduledTaskRunRow, string[]>(
      `SELECT * FROM scheduled_task_runs WHERE status = 'running' AND ${where}`,
    )
    .all(...params);

const finishAll = (
  db: Database,
  rows: ReadonlyArray<ScheduledTaskRunRow>,
  outcomeFor: (row: ScheduledTaskRunRow) => RunOutcome | null,
): ReadonlyArray<FinishedRun> =>
  rows.flatMap((row) => {
    const outcome = outcomeFor(row);
    const finished = outcome ? finishRun(db, row.id, outcome) : null;
    return finished ? [finished] : [];
  });

export const settleRunsForTurn = (
  db: Database,
  turnId: string,
  turn: TurnState,
  now: string,
): ReadonlyArray<FinishedRun> => {
  const outcome = turnOutcome(turn, now);
  if (!outcome) return [];
  return finishAll(db, runningRuns(db, "turn_id = ?", turnId), (row) => {
    if (
      row.triage_json &&
      outcome.status === "completed" &&
      activeWorkers(db, decodeTriage(row.triage_json).workers)
    )
      return null;
    return outcome;
  });
};

export const settleRunsWithDeletedTurns = (db: Database, now: string) =>
  finishAll(
    db,
    runningRuns(db, "turn_id IS NOT NULL AND turn_id NOT IN (SELECT id FROM turns)"),
    () => ({ status: "failed", error: THREAD_DELETED, completedAt: now }),
  );

export const settleInterruptedRuns = (db: Database, now: string) =>
  finishAll(db, runningRuns(db, "1 = 1"), (row) => {
    const turn = row.turn_id ? readTurnState(db, row.turn_id) : null;
    const fromTurn = turn ? turnOutcome(turn, now) : null;
    if (row.triage_json) return { status: "failed", error: RESTARTED, completedAt: now };
    return fromTurn ?? { status: "failed", error: RESTARTED, completedAt: now };
  });
