import type { Database, SQLQueryBindings } from "bun:sqlite";
import type {
  LeadDuties,
  LeadSchedule,
  PrWatch,
  ProviderSnapshot,
  Thread,
} from "@scuttle/contracts";
import { PrWatchId, ScheduledTaskId, type ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import type { EventBus } from "../../EventBus.ts";
import { PR_WATCH_COLS, type PrWatchRow, rowToWatch } from "../../prWatch/prWatchRows.ts";
import { finishRun } from "../../schedule/runLifecycle.ts";
import {
  decodeTriage,
  nextCronRun,
  rowToRun,
  rowToTask,
  type ScheduledTaskRow,
  type ScheduledTaskRunRow,
  TASK_SELECT,
} from "../../schedule/taskHelpers.ts";
import { pendingReports } from "../../schedule/triage.ts";
import { syncWebhookSetting } from "../../schedule/webhook.ts";
import { readLeadHost } from "../leadHost.ts";
import { localizeAutomation, localizeKnown } from "./localizeSelection.ts";

const MAX_RUNS_PER_SCHEDULE = 20;
/** Triage runs list every issue, and a move has to fit in one relayed request. */
const MAX_RUN_HISTORY_BYTES = 1024 * 1024;
const RUN_LEFT_BEHIND = "The agent moved to another machine before this run finished.";

export const NO_DUTIES: LeadDuties = { schedules: [], prWatches: [] };

type Lead = Pick<Thread, "id" | "projectId">;

const taskRows = (db: Database, threadId: ThreadId) =>
  db
    .query<ScheduledTaskRow, [string]>(`${TASK_SELECT} WHERE t.thread_id = ? ORDER BY t.created_at`)
    .all(threadId);

const watchesOf = (db: Database, threadId: ThreadId) =>
  db
    .query<PrWatchRow, [string]>(
      `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE thread_id = ? ORDER BY created_at`,
    )
    .all(threadId)
    .map(rowToWatch);

/** Everything on this machine that wakes the thread by itself. */
export const readDuties = (db: Database, threadId: ThreadId): LeadDuties => {
  let historyBytes = 0;
  const travels = (row: ScheduledTaskRunRow, index: number) => {
    historyBytes += row.triage_json?.length ?? 0;
    const isRecent = index < MAX_RUNS_PER_SCHEDULE && historyBytes <= MAX_RUN_HISTORY_BYTES;

    return row.status === "running" || isRecent;
  };
  const runsOf = db.query<ScheduledTaskRunRow, [string]>(
    "SELECT * FROM scheduled_task_runs WHERE task_id = ? ORDER BY started_at DESC, rowid DESC",
  );

  return {
    schedules: taskRows(db, threadId).map((row) => ({
      task: rowToTask(row),
      runs: runsOf
        .all(row.id)
        .filter(travels)
        .map((run) => ({
          run: rowToRun(run),
          turnId: run.turn_id === null ? null : TurnId.make(run.turn_id),
        })),
    })),
    prWatches: watchesOf(db, threadId),
  };
};

const upsert = (db: Database, table: string, row: Record<string, SQLQueryBindings>) => {
  const columns = Object.keys(row);
  db.query(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
     ON CONFLICT(id) DO UPDATE SET ${columns.map((name) => `${name} = excluded.${name}`).join(", ")}`,
  ).run(...Object.values(row));
};

const toJson = (value: unknown) => (value === undefined ? null : JSON.stringify(value));

const saveSchedule = (db: Database, lead: Lead, { task, runs }: LeadSchedule) => {
  upsert(db, "scheduled_tasks", {
    id: task.id,
    project_id: lead.projectId,
    thread_id: lead.id,
    name: task.name,
    prompt: task.prompt,
    automation_json: toJson(task.automation),
    cron_expression: task.cronExpression ?? null,
    run_at: task.runAt ?? null,
    timezone: task.timezone,
    enabled: Number(task.enabled),
    exact_timing: Number(task.exactTiming),
    max_iterations: task.maxIterations ?? null,
    run_count: task.runCount,
    next_run_at: task.nextRunAt ?? null,
    last_run_at: task.lastRunAt ?? null,
    last_status: task.lastStatus ?? null,
    last_error: task.lastError ?? null,
    runtime: task.runtime,
    branch: task.branch ?? null,
    model_selection_json: toJson(task.modelSelection),
    created_at: task.createdAt,
    updated_at: task.updatedAt,
  });
  // Each machine makes its own address and secret, so no secret ever travels.
  syncWebhookSetting(db, task.id, task.webhook !== undefined, new Date().toISOString());

  for (const { run, turnId } of runs) {
    upsert(db, "scheduled_task_runs", {
      id: run.id,
      task_id: task.id,
      thread_id: lead.id,
      turn_id: turnId,
      status: run.status,
      error: run.error ?? null,
      started_at: run.startedAt,
      completed_at: run.completedAt ?? null,
      triage_json: toJson(run.triage),
      cost_usd: run.costUsd ?? null,
    });
  }
};

const saveWatch = (db: Database, lead: Lead, watch: PrWatch) =>
  upsert(db, "pr_watches", {
    id: watch.id,
    thread_id: lead.id,
    project_id: lead.projectId,
    forge: watch.forge,
    repo: watch.repo,
    pr_number: watch.number,
    url: watch.url,
    title: watch.title,
    until_mode: watch.until,
    status: watch.status,
    last_head_sha: watch.lastHeadSha ?? null,
    last_snapshot_json: toJson(watch.lastSnapshot),
    last_wake_reason: watch.lastWakeReason ?? null,
    last_error: watch.lastError ?? null,
    last_checked_at: watch.lastCheckedAt ?? null,
    created_at: watch.createdAt,
    updated_at: watch.updatedAt,
  });

/** Ends runs that nothing on this machine will finish. An open one would block the next triage. */
const closeStrandedRuns = (db: Database, threadId: ThreadId, keep: ReadonlySet<string>) => {
  const open = db
    .query<ScheduledTaskRunRow, [string]>(
      "SELECT * FROM scheduled_task_runs WHERE thread_id = ? AND status = 'running'",
    )
    .all(threadId);
  for (const { id, triage_json } of open) {
    if (keep.has(id) || (triage_json && pendingReports(db, decodeTriage(triage_json)))) continue;
    finishRun(db, id, {
      status: "failed",
      error: RUN_LEFT_BEHIND,
      completedAt: new Date().toISOString(),
    });
  }
};

/**
 * Gives a lead that arrives exactly what it had on its last machine. Rows here from an earlier
 * stay are updated, and dropped when the lead no longer has them. Call inside the transaction
 * that starts the lead.
 */
export const replaceDuties = (db: Database, lead: Lead, duties: LeadDuties): void => {
  const dropOthers = (table: "scheduled_tasks" | "pr_watches", ids: ReadonlyArray<string>) =>
    db
      .query(
        `DELETE FROM ${table} WHERE thread_id = ? AND id NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(lead.id, JSON.stringify(ids));
  dropOthers(
    "scheduled_tasks",
    duties.schedules.map(({ task }) => task.id),
  );
  dropOthers(
    "pr_watches",
    duties.prWatches.map(({ id }) => id),
  );

  for (const schedule of duties.schedules) saveSchedule(db, lead, schedule);
  for (const watch of duties.prWatches) saveWatch(db, lead, watch);
  const arrived = duties.schedules.flatMap(({ runs }) => runs.map(({ run }) => String(run.id)));
  closeStrandedRuns(db, lead.id, new Set(arrived));
};

/** What a lead had here when it went on without its last machine. */
export const ResumedDuties = Schema.Struct({
  schedules: Schema.Array(
    Schema.Struct({
      id: ScheduledTaskId,
      /** An occurrence that came due while the lead was away. That machine may have run it. */
      missedAt: Schema.NullOr(Schema.String),
    }),
  ),
  prWatches: Schema.Array(PrWatchId),
});
export type ResumedDuties = typeof ResumedDuties.Type;

/**
 * Starts the schedules again that a lead left here, without what came due while it was away. The
 * other machine says later whether it ran that. Call inside the transaction that takes it back.
 */
export const resumeDuties = (
  db: Database,
  threadId: ThreadId,
  from: { readonly name: string },
): ResumedDuties => {
  const now = new Date();
  closeStrandedRuns(db, threadId, new Set());
  const schedules = taskRows(db, threadId).map((row) => {
    const id = ScheduledTaskId.make(row.id);
    if (row.enabled !== 1 || !row.next_run_at || row.next_run_at > now.toISOString())
      return { id, missedAt: null };

    const next = row.cron_expression === null ? null : nextCronRun(row, row.cron_expression, now);
    const detail = `This was due while the agent was on ${from.name}. It runs here if ${from.name} didn't run it.`;
    db.query("UPDATE scheduled_tasks SET next_run_at = ?, last_error = ? WHERE id = ?").run(
      next,
      next === null ? detail : row.last_error,
      row.id,
    );

    return { id, missedAt: row.next_run_at };
  });

  return { schedules, prWatches: watchesOf(db, threadId).map(({ id }) => id) };
};

/** Runs what came due while the lead was away, once it is clear no other machine did. */
export const runMissed = (
  db: Database,
  threadId: ThreadId,
  schedules: ResumedDuties["schedules"],
): void => {
  for (const { id, missedAt } of schedules) {
    if (missedAt === null) continue;
    db.query(
      `UPDATE scheduled_tasks SET next_run_at = ?, last_error = NULL
       WHERE id = ? AND thread_id = ? AND enabled = 1`,
    ).run(missedAt, id, threadId);
  }
};

/**
 * Adds what a lead's last machine still had when it finally let go. The lead already works here,
 * so its own changes win: this only brings what is new and settles what was missed.
 */
export const mergeDuties = (
  db: Database,
  lead: Lead,
  duties: LeadDuties,
  resumed: ResumedDuties,
): void => {
  const known = new Map(resumed.schedules.map((entry) => [String(entry.id), entry]));
  const here = new Set(taskRows(db, lead.id).map(({ id }) => id));
  for (const schedule of duties.schedules) {
    const { task } = schedule;
    const before = known.get(task.id);
    if (!before) {
      if (!here.has(task.id)) saveSchedule(db, lead, schedule);
      continue;
    }
    if (!here.has(task.id) || before.missedAt === null) continue;

    const isStillDue = task.enabled && task.nextRunAt === before.missedAt;
    if (isStillDue) runMissed(db, lead.id, [before]);
    else if (task.cronExpression === undefined) saveSchedule(db, lead, schedule);
  }

  const watched = watchesOf(db, lead.id);
  for (const watch of duties.prWatches) {
    const isKnown =
      resumed.prWatches.includes(watch.id) ||
      watched.some(({ repo, number }) => repo === watch.repo && number === watch.number);
    if (!isKnown) saveWatch(db, lead, watch);
  }
};

/** Swaps models this machine doesn't have for the closest ones it does. */
export const localizeDuties = (
  { schedules, prWatches }: LeadDuties,
  snapshots: ReadonlyArray<ProviderSnapshot>,
): LeadDuties => ({
  prWatches,
  schedules: schedules.map(({ task, runs }) => ({
    runs,
    task: {
      ...task,
      ...(task.modelSelection && {
        modelSelection: localizeKnown(task.modelSelection, snapshots),
      }),
      ...(task.automation && {
        automation: localizeAutomation(task.automation, snapshots),
      }),
    },
  })),
});

/** Shows on open pages which schedules and watches this machine has for the lead now. */
export const publishDuties = (
  db: Database,
  eventBus: EventBus["Service"],
  threadId: ThreadId,
): void => {
  const isHere = readLeadHost(db, threadId) === null;
  for (const row of taskRows(db, threadId)) {
    const task = rowToTask(row);
    eventBus.publishSync(
      isHere ? { kind: "schedule.updated", task } : { kind: "schedule.deleted", taskId: task.id },
    );
  }
  for (const watch of watchesOf(db, threadId)) {
    eventBus.publishSync(
      isHere
        ? { kind: "prWatch.updated", watch }
        : { kind: "prWatch.deleted", watchId: watch.id, threadId },
    );
  }
};
