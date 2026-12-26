import { ProjectId, ScheduledTaskId, ScheduledTaskRunId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { Automation, TriageRun } from "./automation.ts";
import { ModelSelection } from "./provider.ts";
import { ThreadRuntime } from "./thread.ts";

export const ScheduledTaskRunStatus = Schema.Literals(["running", "completed", "failed"]);
export type ScheduledTaskRunStatus = typeof ScheduledTaskRunStatus.Type;

export const ScheduledTaskRun = Schema.Struct({
  id: ScheduledTaskRunId,
  taskId: ScheduledTaskId,
  triage: Schema.optionalKey(TriageRun),
  costUsd: Schema.optionalKey(Schema.Number),
  threadId: Schema.optionalKey(ThreadId),
  status: ScheduledTaskRunStatus,
  error: Schema.optionalKey(Schema.String),
  startedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
});
export type ScheduledTaskRun = typeof ScheduledTaskRun.Type;

export const ScheduledTaskWebhook = Schema.Struct({
  hookId: Schema.String,
  path: Schema.String,
  createdAt: Schema.String,
  lastDeliveryAt: Schema.optionalKey(Schema.String),
});
export type ScheduledTaskWebhook = typeof ScheduledTaskWebhook.Type;

export const ScheduledTaskWebhookCredentials = Schema.Struct({
  hookId: Schema.String,
  path: Schema.String,
  secret: Schema.String,
  signatureHeader: Schema.String,
});
export type ScheduledTaskWebhookCredentials = typeof ScheduledTaskWebhookCredentials.Type;

/** A webhook that another machine received and checked for a schedule whose agent is here now. */
export const ForwardedWebhook = Schema.Struct({
  /** Becomes the id of the run, so a repeated delivery starts nothing. */
  runId: ScheduledTaskRunId,
  contentType: Schema.NullOr(Schema.String),
  bodyText: Schema.String,
  /** Machines that already passed it on. */
  hops: Schema.Int,
});
export type ForwardedWebhook = typeof ForwardedWebhook.Type;

export const ScheduledTask = Schema.Struct({
  id: ScheduledTaskId,
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
  name: Schema.String,
  prompt: Schema.String,
  automation: Schema.optionalKey(Automation),
  cronExpression: Schema.optionalKey(Schema.String),
  runAt: Schema.optionalKey(Schema.String),
  timezone: Schema.String,
  enabled: Schema.Boolean,
  exactTiming: Schema.Boolean,
  maxIterations: Schema.optionalKey(Schema.Number),
  runCount: Schema.Number,
  nextRunAt: Schema.optionalKey(Schema.String),
  lastRunAt: Schema.optionalKey(Schema.String),
  lastStatus: Schema.optionalKey(ScheduledTaskRunStatus),
  lastError: Schema.optionalKey(Schema.String),
  runtime: ThreadRuntime,
  branch: Schema.optionalKey(Schema.String),
  modelSelection: Schema.optionalKey(ModelSelection),
  webhook: Schema.optionalKey(ScheduledTaskWebhook),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ScheduledTask = typeof ScheduledTask.Type;

export const CreateScheduledTaskInput = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  prompt: Schema.String.check(Schema.isMinLength(1)),
  automation: Schema.optionalKey(Automation),
  cronExpression: Schema.optionalKey(Schema.String),
  runAt: Schema.optionalKey(Schema.String),
  timezone: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  exactTiming: Schema.optionalKey(Schema.Boolean),
  maxIterations: Schema.optionalKey(Schema.Number),
  runtime: Schema.optionalKey(ThreadRuntime),
  branch: Schema.optionalKey(Schema.String),
  modelSelection: Schema.optionalKey(ModelSelection),
  webhook: Schema.optionalKey(Schema.Boolean),
});
export type CreateScheduledTaskInput = typeof CreateScheduledTaskInput.Type;

export const UpdateScheduledTaskInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  prompt: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  automation: Schema.optionalKey(Automation),
  cronExpression: Schema.optionalKey(Schema.NullOr(Schema.String)),
  runAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  timezone: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  exactTiming: Schema.optionalKey(Schema.Boolean),
  maxIterations: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  runtime: Schema.optionalKey(ThreadRuntime),
  branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  webhook: Schema.optionalKey(Schema.Boolean),
});
export type UpdateScheduledTaskInput = typeof UpdateScheduledTaskInput.Type;
