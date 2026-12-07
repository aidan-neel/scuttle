import type { Database } from "bun:sqlite";
import type {
  CreateScheduledTaskInput,
  ModelSelection,
  ProviderSnapshot,
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskWebhookCredentials,
  UpdateScheduledTaskInput,
} from "@scuttle/contracts";
import {
  type ProjectId,
  ScheduledTaskId,
  ScheduledTaskRunId,
  type ThreadId,
} from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import {
  checkAntigravityAutomationByProviderId,
  isAntigravityInstance,
} from "../providers/antigravityPolicy.ts";
import * as EventBus from "./EventBus.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProviderService from "./ProviderService.ts";
import { computeNextCronRun } from "./schedule/cronParser.ts";
import {
  attachRunTurn,
  type FinishedRun,
  finishRun,
  settleInterruptedRuns,
  settleRunsForTurn,
  settleRunsWithDeletedTurns,
} from "./schedule/runLifecycle.ts";
import {
  prepareTaskParams,
  rowToRun,
  rowToTask,
  type ScheduledTaskRow,
  type ScheduledTaskRunRow,
  TASK_SELECT,
} from "./schedule/taskHelpers.ts";
import {
  makeWebhookOps,
  syncWebhookSetting,
  type WebhookDelivery,
  type WebhookRequest,
} from "./schedule/webhook.ts";
import * as ThreadService from "./ThreadService.ts";

class ScheduledTaskError extends Schema.TaggedError<ScheduledTaskError>()("ScheduledTaskError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

interface ScheduledTaskServiceOptions {
  readonly tickIntervalMs?: number;
  readonly enableScheduler?: boolean;
  readonly now?: () => Date;
}

export class ScheduledTaskService extends Context.Service<
  ScheduledTaskService,
  {
    readonly list: (projectId?: ProjectId) => Effect.Effect<ReadonlyArray<ScheduledTask>>;
    readonly get: (taskId: ScheduledTaskId) => Effect.Effect<ScheduledTask, ScheduledTaskError>;
    readonly create: (
      input: CreateScheduledTaskInput,
    ) => Effect.Effect<ScheduledTask, ScheduledTaskError>;
    readonly update: (
      taskId: ScheduledTaskId,
      input: UpdateScheduledTaskInput,
    ) => Effect.Effect<ScheduledTask, ScheduledTaskError>;
    readonly remove: (taskId: ScheduledTaskId) => Effect.Effect<void, ScheduledTaskError>;
    readonly runNow: (
      taskId: ScheduledTaskId,
    ) => Effect.Effect<ScheduledTaskRun, ScheduledTaskError>;
    readonly listRuns: (
      taskId: ScheduledTaskId,
      limit?: number,
    ) => Effect.Effect<ReadonlyArray<ScheduledTaskRun>, ScheduledTaskError>;
    readonly tick: () => Effect.Effect<ReadonlyArray<ScheduledTaskRun>>;
    readonly webhookCredentials: (
      taskId: ScheduledTaskId,
      options: { readonly rotate: boolean },
    ) => Effect.Effect<ScheduledTaskWebhookCredentials, ScheduledTaskError>;
    readonly triggerWebhook: (request: WebhookRequest) => Effect.Effect<WebhookDelivery>;
  }
>()("scuttle/server/ScheduledTaskService") {}

const readTaskRow = (db: Database, id: string) =>
  db.query<ScheduledTaskRow, [string]>(`${TASK_SELECT} WHERE t.id = ?`).get(id);

const readRunRow = (db: Database, id: string) =>
  db.query<ScheduledTaskRunRow, [string]>("SELECT * FROM scheduled_task_runs WHERE id = ?").get(id);

const failTask = (detail: string) => Effect.fail(new ScheduledTaskError({ detail }));

const pickScheduledModel = (snapshots: ReadonlyArray<ProviderSnapshot>): ModelSelection | null => {
  const candidates = snapshots.filter((snapshot) => !isAntigravityInstance(snapshot));
  const provider =
    candidates.find(
      (snapshot) => snapshot.enabled && snapshot.status === "ready" && snapshot.models.length > 0,
    ) ?? candidates.find((snapshot) => snapshot.enabled);
  if (!provider) return null;
  const model =
    provider.models.find((entry) => entry.slug === provider.defaultModel) ??
    provider.models.find((entry) => entry.isDefault) ??
    provider.models[0];
  const effort =
    provider.defaultEffort && model?.efforts.includes(provider.defaultEffort)
      ? provider.defaultEffort
      : (model?.defaultEffort ?? model?.efforts[0]);
  return {
    providerId: provider.id,
    providerKind: provider.kind,
    model: model?.slug ?? provider.defaultModel ?? "default",
    ...(effort ? { effort } : {}),
  };
};

const SQL = {
  insertTask:
    "INSERT INTO scheduled_tasks (id, project_id, thread_id, name, prompt, cron_expression, run_at, timezone, enabled, exact_timing, max_iterations, run_count, next_run_at, last_run_at, last_status, last_error, runtime, branch, model_selection_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)",
  updateTask:
    "UPDATE scheduled_tasks SET name = ?, prompt = ?, cron_expression = ?, run_at = ?, timezone = ?, enabled = ?, exact_timing = ?, max_iterations = ?, next_run_at = ?, runtime = ?, branch = ?, model_selection_json = ?, updated_at = ? WHERE id = ?",
  insertRun:
    "INSERT INTO scheduled_task_runs (id, task_id, thread_id, status, error, started_at, completed_at) VALUES (?, ?, ?, 'running', NULL, ?, NULL)",
  dueTasks: `${TASK_SELECT} WHERE t.enabled = 1 AND t.next_run_at IS NOT NULL AND t.next_run_at <= ? ORDER BY t.next_run_at ASC`,
  claimDue:
    "UPDATE scheduled_tasks SET enabled = ?, run_count = ?, next_run_at = ?, last_run_at = ?, last_status = 'running', last_error = NULL, updated_at = ? WHERE id = ? AND enabled = 1 AND run_count = ? AND next_run_at = ?",
  claimNow:
    "UPDATE scheduled_tasks SET enabled = ?, run_count = ?, next_run_at = ?, last_run_at = ?, last_status = 'running', last_error = NULL, updated_at = ? WHERE id = ? AND run_count = ?",
};

const make = (options: ScheduledTaskServiceOptions = {}) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const projects = yield* ProjectService.ProjectService;
    const providers = yield* ProviderService.ProviderService;
    const threads = yield* ThreadService.ThreadService;
    const now = options.now ?? (() => new Date());
    let disposed = false;
    const publishFinished = (finished: ReadonlyArray<FinishedRun>) => {
      for (const { run, task } of finished) {
        if (task) eventBus.publishSync({ kind: "schedule.updated", task });
        eventBus.publishSync({ kind: "schedule.run.upserted", run });
      }
    };
    publishFinished(settleInterruptedRuns(db, now().toISOString()));
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        eventBus.subscribe((event) => {
          if (event.kind === "turn.upserted" && event.turn.status !== "running") {
            const { turn } = event;
            publishFinished(
              settleRunsForTurn(
                db,
                turn.id,
                {
                  status: turn.status,
                  error: turn.error ?? null,
                  completedAt: turn.completedAt ?? null,
                },
                now().toISOString(),
              ),
            );
          }
          if (event.kind === "thread.deleted")
            publishFinished(settleRunsWithDeletedTurns(db, now().toISOString()));
        }),
      ),
      (unsubscribe) =>
        Effect.sync(() => {
          disposed = true;
          unsubscribe();
        }),
    );

    const get = Effect.fn("ScheduledTaskService.get")(function* (taskId: ScheduledTaskId) {
      const row = readTaskRow(db, taskId);
      return row ? rowToTask(row) : yield* failTask(`Scheduled task "${taskId}" was not found.`);
    });

    const list = (projectId?: ProjectId) =>
      Effect.sync(() =>
        db
          .query<ScheduledTaskRow, string[]>(
            projectId
              ? `${TASK_SELECT} WHERE t.project_id = ? ORDER BY t.created_at DESC`
              : `${TASK_SELECT} ORDER BY t.created_at DESC`,
          )
          .all(...(projectId ? [projectId] : []))
          .map(rowToTask),
      );

    const persistTask = (
      id: ScheduledTaskId,
      existing: ScheduledTask | null,
      input: CreateScheduledTaskInput | UpdateScheduledTaskInput,
      projectId?: ProjectId,
      threadId?: ThreadId,
    ) =>
      Effect.try({
        try: () => prepareTaskParams(id, existing, input, now()),
        catch: (e) =>
          new ScheduledTaskError({ detail: e instanceof Error ? e.message : String(e) }),
      }).pipe(
        Effect.flatMap((fields) => {
          if (existing === null)
            db.prepare(SQL.insertTask).run(id, projectId!, threadId ?? null, ...fields, fields[12]);
          else db.prepare(SQL.updateTask).run(...fields, existing.id);
          syncWebhookSetting(db, id, input.webhook, now().toISOString());
          const saved = rowToTask(readTaskRow(db, id)!);
          return eventBus.publish({ kind: "schedule.updated", task: saved }).pipe(Effect.as(saved));
        }),
      );

    const mapErr = (e: { readonly message: string }) =>
      new ScheduledTaskError({ detail: e.message });
    const checkSelection = (sel: ModelSelection | null | undefined) => {
      const err = sel
        ? checkAntigravityAutomationByProviderId(
            db,
            sel.providerId,
            sel.providerKind,
            "scheduled tasks",
          )
        : null;
      return err ? failTask(err) : Effect.void;
    };

    const create = Effect.fn("ScheduledTaskService.create")(function* (
      input: CreateScheduledTaskInput,
    ) {
      yield* projects.get(input.projectId).pipe(Effect.mapError(mapErr));
      let threadSelection: ModelSelection | undefined;
      if (input.threadId) {
        const detail = yield* threads.getDetail(input.threadId).pipe(Effect.mapError(mapErr));
        if (detail.thread.projectId !== input.projectId) {
          return yield* failTask(
            `Thread "${input.threadId}" does not belong to project "${input.projectId}".`,
          );
        }
        threadSelection = detail.thread.modelSelection;
      }
      yield* checkSelection(input.modelSelection ?? threadSelection);
      const id = ScheduledTaskId.make(crypto.randomUUID());
      return yield* persistTask(id, null, input, input.projectId, input.threadId);
    });

    const update = Effect.fn("ScheduledTaskService.update")(function* (
      taskId: ScheduledTaskId,
      input: UpdateScheduledTaskInput,
    ) {
      const existing = yield* get(taskId);
      yield* checkSelection(
        input.modelSelection === undefined ? existing.modelSelection : input.modelSelection,
      );
      return yield* persistTask(taskId, existing, input);
    });

    const remove = Effect.fn("ScheduledTaskService.remove")(function* (taskId: ScheduledTaskId) {
      const existing = yield* get(taskId);
      db.prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(existing.id);
      yield* eventBus.publish({ kind: "schedule.deleted", taskId: existing.id });
    });

    const listRuns = Effect.fn("ScheduledTaskService.listRuns")(function* (
      taskId: ScheduledTaskId,
      limit = 50,
    ) {
      yield* get(taskId);
      return db
        .query<ScheduledTaskRunRow, [string, number]>(
          "SELECT * FROM scheduled_task_runs WHERE task_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?",
        )
        .all(taskId, Math.max(1, Math.min(200, Math.floor(limit))))
        .map(rowToRun);
    });

    const dispatchTaskTarget = (task: ScheduledTask, prompt: string) =>
      Effect.gen(function* () {
        if (task.threadId) {
          const detailOpt = yield* threads.getDetail(task.threadId).pipe(Effect.option);
          if (detailOpt._tag === "Some") {
            yield* checkSelection(task.modelSelection ?? detailOpt.value.thread.modelSelection);
            const sent = yield* threads.dispatchTurn(
              task.threadId,
              {
                prompt,
                ...(task.modelSelection ? { modelSelection: task.modelSelection } : {}),
              },
              { origin: "system" },
            );
            if (sent.kind === "queued")
              return yield* failTask("The scheduled turn was queued instead of starting.");
            return { threadId: task.threadId, turnId: sent.turn.id };
          }
        }
        const project = yield* projects.get(task.projectId);
        const picked = task.modelSelection ?? pickScheduledModel(yield* providers.listSnapshots());
        if (!picked)
          return yield* failTask(
            "No enabled non-Antigravity provider was found for this scheduled task. Choose a model for the task, or enable another provider in Settings > Providers.",
          );
        yield* checkSelection(picked);
        const created = yield* threads.create({
          projectId: project.id,
          title: task.name,
          prompt,
          runtime: task.runtime,
          branch: task.branch ?? (project.defaultBranch || "main"),
          modelSelection: picked,
        });
        const [turn] = created.turns;
        if (!turn) return yield* failTask("The scheduled thread was created without a turn.");
        return { threadId: created.thread.id, turnId: turn.id };
      });

    const claimAndRunRow = (
      row: ScheduledTaskRow,
      currentNow: Date,
      requireDueMatch: boolean,
      promptFor: (task: ScheduledTask) => string = (task) => task.prompt,
    ) =>
      Effect.gen(function* () {
        const nowIso = currentNow.toISOString();
        const nextCount = row.run_count + 1;
        const done =
          (row.cron_expression === null && row.run_at !== null) ||
          (row.max_iterations !== null && nextCount >= row.max_iterations);
        const nextEn = done ? 0 : requireDueMatch ? 1 : row.enabled;
        const nextRunAt =
          nextEn === 0
            ? null
            : row.cron_expression !== null &&
                (requireDueMatch || !row.next_run_at || row.next_run_at <= nowIso)
              ? computeNextCronRun(row.cron_expression, currentNow, {
                  exactTiming: row.exact_timing === 1,
                  seedKey: row.id,
                  timezone: row.timezone,
                }).toISOString()
              : row.next_run_at;
        const claimArgs = requireDueMatch
          ? [nextEn, nextCount, nextRunAt, nowIso, nowIso, row.id, row.run_count, row.next_run_at]
          : [nextEn, nextCount, nextRunAt, nowIso, nowIso, row.id, row.run_count];
        if (
          db.prepare(requireDueMatch ? SQL.claimDue : SQL.claimNow).run(...claimArgs).changes === 0
        )
          return null;

        const claimedRow = readTaskRow(db, row.id);
        if (!claimedRow) return null;
        const task = rowToTask(claimedRow);
        const runId = ScheduledTaskRunId.make(crypto.randomUUID());
        db.prepare(SQL.insertRun).run(runId, task.id, task.threadId ?? null, nowIso);
        yield* eventBus.publish({ kind: "schedule.updated", task });
        yield* eventBus.publish({
          kind: "schedule.run.upserted",
          run: rowToRun(readRunRow(db, runId)!),
        });

        const dispatched = yield* dispatchTaskTarget(task, promptFor(task)).pipe(
          Effect.map((target) =>
            attachRunTurn(db, runId, target.threadId, target.turnId, now().toISOString()),
          ),
          Effect.catch((err) =>
            Effect.succeed(
              finishRun(db, runId, {
                status: "failed",
                error: err.message,
                completedAt: now().toISOString(),
              }),
            ),
          ),
        );
        const settled = dispatched ?? { run: rowToRun(readRunRow(db, runId)!), task: null };
        publishFinished([settled]);
        return settled.run;
      });

    const tick = Effect.fn("ScheduledTaskService.tick")(function* () {
      if (disposed) return [];
      const currentNow = now();
      const dueRows = db
        .query<ScheduledTaskRow, [string]>(SQL.dueTasks)
        .all(currentNow.toISOString());
      const runs: ScheduledTaskRun[] = [];
      for (const row of dueRows) {
        const run = yield* claimAndRunRow(row, currentNow, true);
        if (run) runs.push(run);
      }
      return runs;
    });

    const runNow = Effect.fn("ScheduledTaskService.runNow")(function* (taskId: ScheduledTaskId) {
      const row = readTaskRow(db, taskId);
      if (!row) return yield* failTask(`Scheduled task "${taskId}" was not found.`);
      return (
        (yield* claimAndRunRow(row, now(), false)) ??
        (yield* failTask(`Scheduled task "${taskId}" could not be claimed.`))
      );
    });

    const { webhookCredentials, triggerWebhook } = makeWebhookOps({
      db,
      now,
      rateLimit: { max: 10, windowMs: 60_000 },
      getTask: get,
      fail: failTask,
      readTaskRow: (taskId) => readTaskRow(db, taskId),
      runRow: (row, currentNow, promptFor) => claimAndRunRow(row, currentNow, false, promptFor),
    });

    if (options.enableScheduler ?? true) {
      const interval = Duration.millis(options.tickIntervalMs ?? 15_000);
      yield* Effect.sleep(interval).pipe(
        Effect.andThen(
          tick().pipe(
            Effect.catchCause(() => Effect.void),
            Effect.repeat(Schedule.spaced(interval)),
          ),
        ),
        Effect.forkScoped,
      );
    }

    return ScheduledTaskService.of({
      list,
      get,
      create,
      update,
      remove,
      runNow,
      listRuns,
      tick,
      webhookCredentials,
      triggerWebhook,
    });
  });

export const layer = (options: ScheduledTaskServiceOptions = {}) =>
  Layer.effect(ScheduledTaskService, make(options));
