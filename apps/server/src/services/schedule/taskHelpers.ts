import { omitUndefined } from "@scuttle/shared/object";
import {
  Automation,
  TriageRun,
  type CreateScheduledTaskInput,
  ModelSelection,
  type ProviderSnapshot,
  type ScheduledTask,
  type ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ThreadRuntime,
  type UpdateScheduledTaskInput,
} from "@scuttle/contracts";
import { parseCronExpression } from "@scuttle/shared/cron";
import { ProjectId, ScheduledTaskId, ScheduledTaskRunId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { automationCron, computeNextCronRun } from "@scuttle/shared/nextCronRun";
import { isAntigravityInstance } from "../../providers/antigravityPolicy.ts";
import { toWebhookView } from "./webhook.ts";

export const TASK_SELECT =
  "SELECT t.*, w.hook_id AS webhook_hook_id, w.created_at AS webhook_created_at, w.last_delivery_at AS webhook_last_delivery_at FROM scheduled_tasks t LEFT JOIN scheduled_task_webhooks w ON w.task_id = t.id";

export interface ScheduledTaskRow {
  readonly id: string;
  readonly project_id: string;
  readonly thread_id: string | null;
  readonly name: string;
  readonly prompt: string;
  readonly automation_json: string | null;
  readonly cron_expression: string | null;
  readonly run_at: string | null;
  readonly timezone: string;
  readonly enabled: number;
  readonly exact_timing: number;
  readonly max_iterations: number | null;
  readonly run_count: number;
  readonly next_run_at: string | null;
  readonly last_run_at: string | null;
  readonly last_status: string | null;
  readonly last_error: string | null;
  readonly runtime: string;
  readonly branch: string | null;
  readonly model_selection_json: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly webhook_hook_id: string | null;
  readonly webhook_created_at: string | null;
  readonly webhook_last_delivery_at: string | null;
}

/** When a cron schedule runs next, counted from `after`. */
export const nextCronRun = (
  row: Pick<ScheduledTaskRow, "id" | "exact_timing" | "timezone">,
  cronExpression: string,
  after: Date,
): string =>
  computeNextCronRun(cronExpression, after, {
    exactTiming: row.exact_timing === 1,
    seedKey: row.id,
    timezone: row.timezone,
  }).toISOString();

export interface ScheduledTaskRunRow {
  readonly id: string;
  readonly task_id: string;
  readonly thread_id: string | null;
  readonly triage_json: string | null;
  readonly cost_usd: number | null;
  readonly turn_id: string | null;
  readonly status: string;
  readonly error: string | null;
  readonly started_at: string;
  readonly completed_at: string | null;
}

export const decodeTriage = Schema.decodeUnknownSync(Schema.fromJsonString(TriageRun));
const decodeRuntime = Schema.decodeUnknownOption(ThreadRuntime);
const decodeRunStatus = Schema.decodeUnknownOption(ScheduledTaskRunStatus);
const decodeModelSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));

export const rowToTask = (row: ScheduledTaskRow): ScheduledTask => {
  const runtimeOpt = decodeRuntime(row.runtime);
  const statusOpt = row.last_status ? decodeRunStatus(row.last_status) : null;
  const modelOpt = row.model_selection_json ? decodeModelSelection(row.model_selection_json) : null;
  return {
    id: ScheduledTaskId.make(row.id),
    projectId: ProjectId.make(row.project_id),
    ...(row.thread_id ? { threadId: ThreadId.make(row.thread_id) } : {}),
    name: row.name,
    ...(row.automation_json
      ? {
          automation: Schema.decodeUnknownSync(Schema.fromJsonString(Automation))(
            row.automation_json,
          ),
        }
      : {}),
    prompt: row.prompt,
    ...omitUndefined({
      cronExpression: row.cron_expression || undefined,
      runAt: row.run_at || undefined,
    }),
    timezone: row.timezone,
    enabled: row.enabled === 1,
    exactTiming: row.exact_timing === 1,
    ...(typeof row.max_iterations === "number" ? { maxIterations: row.max_iterations } : {}),
    runCount: row.run_count,
    ...omitUndefined({
      nextRunAt: row.next_run_at || undefined,
      lastRunAt: row.last_run_at || undefined,
    }),
    ...(statusOpt?._tag === "Some" ? { lastStatus: statusOpt.value } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    runtime: runtimeOpt._tag === "Some" ? runtimeOpt.value : "local",
    ...(row.branch ? { branch: row.branch } : {}),
    ...(modelOpt?._tag === "Some" ? { modelSelection: modelOpt.value } : {}),
    ...(row.webhook_hook_id && row.webhook_created_at
      ? {
          webhook: toWebhookView({
            hookId: row.webhook_hook_id,
            createdAt: row.webhook_created_at,
            lastDeliveryAt: row.webhook_last_delivery_at,
          }),
        }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const rowToRun = (row: ScheduledTaskRunRow): ScheduledTaskRun => {
  const statusOpt = decodeRunStatus(row.status);
  return {
    id: ScheduledTaskRunId.make(row.id),
    taskId: ScheduledTaskId.make(row.task_id),
    ...(row.thread_id ? { threadId: ThreadId.make(row.thread_id) } : {}),
    status: statusOpt._tag === "Some" ? statusOpt.value : "failed",
    ...(row.error ? { error: row.error } : {}),
    ...(row.triage_json ? { triage: decodeTriage(row.triage_json) } : {}),
    ...(row.cost_usd != null ? { costUsd: row.cost_usd } : {}),
    startedAt: row.started_at,
    ...(row.completed_at ? { completedAt: row.completed_at } : {}),
  };
};

const failErr = (msg: string): never => {
  throw new Error(msg);
};

const reqText = (v: string | undefined, fallback: string | undefined, label: string) =>
  v !== undefined ? v.trim() || failErr(`${label} must not be empty.`) : fallback!;

export const prepareTaskParams = (
  id: ScheduledTaskId,
  existing: ScheduledTask | null,
  input: CreateScheduledTaskInput | UpdateScheduledTaskInput,
  nowDate: Date,
) => {
  const hasWebhook = input.webhook ?? existing?.webhook !== undefined;
  const name = reqText(input.name, existing?.name, "Task name");
  const prompt = reqText(input.prompt, existing?.prompt, "Task prompt");
  const automation = input.automation ?? existing?.automation;
  if (
    automation &&
    (hasWebhook ||
      input.runAt ||
      input.maxIterations ||
      input.modelSelection ||
      (existing && existing.automation?.agentId !== automation.agentId))
  )
    failErr("Automations require a fixed agent and recurring schedule.");
  const cronIn = automation ? automationCron(automation) : input.cronExpression;
  const runAtIn = input.runAt;
  if (cronIn != null && runAtIn != null)
    failErr("Specify either 'cronExpression' or 'runAt', not both.");
  let cronExpr = runAtIn != null ? null : (existing?.cronExpression ?? null);
  if (cronIn === null) cronExpr = null;
  else if (cronIn !== undefined) parseCronExpression((cronExpr = cronIn.trim()));
  let runAt = cronIn != null ? null : (existing?.runAt ?? null);
  if (runAtIn === null) runAt = null;
  else if (runAtIn !== undefined) {
    const ms = Date.parse(runAtIn.trim());
    if (!runAtIn.trim() || !Number.isFinite(ms)) failErr(`Invalid ISO timestamp "${runAtIn}".`);
    runAt = new Date(ms).toISOString();
  }
  if (cronExpr === null && runAt === null && !hasWebhook)
    failErr("Either 'cronExpression', 'runAt', or 'webhook: true' is required.");
  const timezone = reqText(input.timezone, existing?.timezone ?? "UTC", "Timezone");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    failErr(`Invalid timezone "${timezone}".`);
  }
  const maxIterations =
    input.maxIterations === undefined
      ? (existing?.maxIterations ?? null)
      : input.maxIterations === null
        ? null
        : Number.isInteger(input.maxIterations) && input.maxIterations >= 1
          ? input.maxIterations
          : failErr("maxIterations must be an integer >= 1.");
  const enabled = input.enabled ?? existing?.enabled ?? true;
  const exactTiming = automation ? true : (input.exactTiming ?? existing?.exactTiming ?? false);
  const exhausted = maxIterations !== null && (existing?.runCount ?? 0) >= maxIterations;
  const nextRunAt =
    !enabled || exhausted
      ? null
      : cronExpr !== null
        ? computeNextCronRun(cronExpr, nowDate, {
            exactTiming,
            seedKey: id,
            timezone,
          }).toISOString()
        : existing !== null && runAtIn === undefined && existing.enabled && existing.nextRunAt
          ? existing.nextRunAt
          : runAt;
  const modelSelection =
    input.modelSelection === undefined
      ? existing?.modelSelection
      : (input.modelSelection ?? undefined);
  return [
    name,
    prompt,
    cronExpr,
    runAt,
    timezone,
    enabled ? 1 : 0,
    exactTiming ? 1 : 0,
    maxIterations,
    nextRunAt,
    input.runtime ?? existing?.runtime ?? "local",
    input.branch === undefined ? (existing?.branch ?? null) : input.branch?.trim() || null,
    modelSelection ? JSON.stringify(modelSelection) : null,
    automation ? JSON.stringify(automation) : null,
    nowDate.toISOString(),
  ] as const;
};

/** The model of a schedule that names none and starts a new thread. */
export const pickScheduledModel = (
  snapshots: ReadonlyArray<ProviderSnapshot>,
): ModelSelection | null => {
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
