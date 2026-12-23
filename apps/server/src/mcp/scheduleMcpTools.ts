import { omitUndefined } from "@scuttle/shared/object";
import {
  ReportOutcome,
  EffortLevel,
  ModelSelection,
  ProviderKind,
  ThreadRuntime,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ScheduledTaskId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as ScheduledTaskService from "../services/ScheduledTaskService.ts";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

type ScheduledTaskServiceShape = ScheduledTaskService.ScheduledTaskService["Service"];

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const PosInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));

const ModelSelectionInputSchema = Schema.Struct({
  providerId: NonEmpty,
  providerKind: ProviderKind,
  model: NonEmpty,
  effort: Schema.optionalKey(EffortLevel),
});

const ScheduleTaskArgsSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  prompt: NonEmpty,
  projectId: Schema.optionalKey(NonEmpty),
  threadId: Schema.optionalKey(NonEmpty),
  useCurrentThread: Schema.optionalKey(Schema.Boolean),
  cronExpression: Schema.optionalKey(NonEmpty),
  runAt: Schema.optionalKey(NonEmpty),
  timezone: Schema.optionalKey(NonEmpty),
  enabled: Schema.optionalKey(Schema.Boolean),
  exactTiming: Schema.optionalKey(Schema.Boolean),
  maxIterations: Schema.optionalKey(PosInt),
  runtime: Schema.optionalKey(ThreadRuntime),
  branch: Schema.optionalKey(NonEmpty),
  modelSelection: Schema.optionalKey(ModelSelectionInputSchema),
});

const ListScheduledTasksArgsSchema = Schema.Struct({
  projectId: Schema.optionalKey(NonEmpty),
  allProjects: Schema.optionalKey(Schema.Boolean),
});

const UpdateScheduledTaskArgsSchema = Schema.Struct({
  taskId: NonEmpty,
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  prompt: Schema.optionalKey(NonEmpty),
  cronExpression: Schema.optionalKey(Schema.NullOr(NonEmpty)),
  runAt: Schema.optionalKey(Schema.NullOr(NonEmpty)),
  timezone: Schema.optionalKey(NonEmpty),
  enabled: Schema.optionalKey(Schema.Boolean),
  exactTiming: Schema.optionalKey(Schema.Boolean),
  maxIterations: Schema.optionalKey(Schema.NullOr(PosInt)),
  runtime: Schema.optionalKey(ThreadRuntime),
  branch: Schema.optionalKey(Schema.NullOr(NonEmpty)),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelectionInputSchema)),
});

const TaskIdArgsSchema = Schema.Struct({
  taskId: NonEmpty,
});

const toModelSelection = (input: typeof ModelSelectionInputSchema.Type): ModelSelection =>
  Schema.decodeUnknownSync(ModelSelection)({
    providerId: ProviderId.make(input.providerId),
    providerKind: input.providerKind,
    model: input.model,
    ...omitUndefined({ effort: input.effort }),
  });

const MODEL_SELECTION_SCHEMA = {
  type: "object",
  properties: {
    providerId: { type: "string", minLength: 1 },
    providerKind: {
      type: "string",
      enum: [...ProviderKind.literals],
    },
    model: { type: "string", minLength: 1 },
    effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
  },
  required: ["providerId", "providerKind", "model"],
};

export const SCHEDULE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_automation_report",
    title: "Report an automation outcome",
    description:
      "Report an issue in the active scheduled batch. For fixed, include the worker thread ID, HTTPS PR, CI and evidence for every required check. For needs-info, include an HTTPS comment link if available.",
    inputSchema: {
      type: "object",
      required: ["runId", "issueId", "outcome"],
      properties: {
        runId: { type: "string" },
        issueId: { type: "string" },
        outcome: {
          type: "object",
          required: ["kind", "reason"],
          properties: {
            kind: { type: "string", enum: ["fixed", "needs-info", "triaged", "skipped", "failed"] },
            reason: { type: "string" },
            comment: { type: "string" },
            worker: { type: "string" },
            pr: { type: "string" },
            ci: { type: "string", enum: ["passed", "failed", "pending", "unknown"] },
            evidence: {
              type: "array",
              items: {
                type: "object",
                required: ["check", "summary"],
                properties: {
                  check: { type: "string", enum: ["tests", "typecheck", "screenshot"] },
                  summary: { type: "string" },
                  url: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: "scuttle_schedule_task",
    title: "Create Scheduled Task",
    description:
      "Schedule a recurring 5-field cron job (@hourly, @daily, @weekly, @monthly, or standard 5 fields) or a one-shot ISO runAt timer that creates a thread or dispatches a turn on schedule.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 160 },
        prompt: { type: "string", minLength: 1 },
        projectId: { type: "string", minLength: 1 },
        threadId: { type: "string", minLength: 1 },
        useCurrentThread: { type: "boolean", default: false },
        cronExpression: { type: "string", minLength: 1 },
        runAt: { type: "string", minLength: 1 },
        timezone: { type: "string", minLength: 1, default: "UTC" },
        enabled: { type: "boolean", default: true },
        exactTiming: { type: "boolean", default: false },
        maxIterations: { type: "integer", minimum: 1 },
        runtime: { type: "string", enum: ["local", "worktree"], default: "local" },
        branch: { type: "string", minLength: 1 },
        modelSelection: MODEL_SELECTION_SCHEMA,
      },
      required: ["name", "prompt"],
    },
  },
  {
    name: "scuttle_list_scheduled_tasks",
    title: "List Scheduled Tasks",
    description: "List scheduled tasks in the current project or across all projects.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", minLength: 1 },
        allProjects: { type: "boolean", default: false },
      },
      required: [],
    },
  },
  {
    name: "scuttle_update_scheduled_task",
    title: "Update Scheduled Task",
    description:
      "Update, pause, or resume an existing scheduled task by taskId (supports setting enabled, cronExpression, runAt, prompt, maxIterations, or modelSelection).",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", minLength: 1 },
        name: { type: "string", minLength: 1, maxLength: 160 },
        prompt: { type: "string", minLength: 1 },
        cronExpression: { type: ["string", "null"] },
        runAt: { type: ["string", "null"] },
        timezone: { type: "string", minLength: 1 },
        enabled: { type: "boolean" },
        exactTiming: { type: "boolean" },
        maxIterations: { type: ["integer", "null"], minimum: 1 },
        runtime: { type: "string", enum: ["local", "worktree"] },
        branch: { type: ["string", "null"] },
        modelSelection: { oneOf: [MODEL_SELECTION_SCHEMA, { type: "null" }] },
      },
      required: ["taskId"],
    },
  },
  {
    name: "scuttle_delete_scheduled_task",
    title: "Delete Scheduled Task",
    description: "Delete a scheduled task and its run history by taskId.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", minLength: 1 },
      },
      required: ["taskId"],
    },
  },
  {
    name: "scuttle_run_scheduled_task_now",
    title: "Run Scheduled Task Now",
    description:
      "Start an immediate run of a scheduled task by taskId and record it in run history. The run stays running until its turn finishes.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", minLength: 1 },
      },
      required: ["taskId"],
    },
  },
];

export const SCHEDULE_MCP_TOOL_NAMES = SCHEDULE_MCP_TOOLS.map((tool) => tool.name);

const assertTaskTarget = (
  guard: AntigravityGuard,
  task: {
    readonly threadId?: ThreadId | undefined;
    readonly modelSelection?: ModelSelection | null | undefined;
  },
  actionLabel: string,
) => {
  if (task.modelSelection) guard.assertSelection(task.modelSelection, actionLabel);
  if (task.threadId) guard.assertThread(task.threadId, actionLabel);
};

export const dispatchScheduleMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: ScheduledTaskServiceShape,
  guard: AntigravityGuard,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_automation_report":
      await Effect.runPromise(
        service.report(session.threadId, Schema.decodeUnknownSync(ReportOutcome)(args)),
      );
      return { recorded: true };
    case "scuttle_schedule_task": {
      const parsed = Schema.decodeUnknownSync(ScheduleTaskArgsSchema)(args);
      const threadId = parsed.threadId
        ? ThreadId.make(parsed.threadId)
        : parsed.useCurrentThread
          ? ThreadId.make(session.threadId)
          : undefined;
      const modelSelection = parsed.modelSelection && toModelSelection(parsed.modelSelection);
      assertTaskTarget(guard, { threadId, modelSelection }, "scheduling a task");
      return await Effect.runPromise(
        service.create({
          projectId: ProjectId.make(parsed.projectId ?? session.projectId),
          ...(threadId ? { threadId } : {}),
          name: parsed.name,
          prompt: parsed.prompt,
          ...omitUndefined({
            cronExpression: parsed.cronExpression,
            runAt: parsed.runAt,
            timezone: parsed.timezone,
            enabled: parsed.enabled,
            exactTiming: parsed.exactTiming,
            maxIterations: parsed.maxIterations,
            runtime: parsed.runtime,
            branch: parsed.branch,
            modelSelection,
          }),
        }),
      );
    }
    case "scuttle_list_scheduled_tasks": {
      const parsed = Schema.decodeUnknownSync(ListScheduledTasksArgsSchema)(args);
      const projectId = parsed.allProjects
        ? undefined
        : ProjectId.make(parsed.projectId ?? session.projectId);
      const tasks = await Effect.runPromise(service.list(projectId));
      return { projectId: projectId ?? null, tasks };
    }
    case "scuttle_update_scheduled_task": {
      const parsed = Schema.decodeUnknownSync(UpdateScheduledTaskArgsSchema)(args);
      const modelSelection =
        parsed.modelSelection === undefined
          ? undefined
          : parsed.modelSelection === null
            ? null
            : toModelSelection(parsed.modelSelection);
      const taskId = ScheduledTaskId.make(parsed.taskId);
      const existing = await Effect.runPromise(service.get(taskId));
      assertTaskTarget(
        guard,
        modelSelection === undefined ? existing : { ...existing, modelSelection },
        "updating a scheduled task",
      );
      return await Effect.runPromise(
        service.update(taskId, {
          ...omitUndefined({
            name: parsed.name,
            prompt: parsed.prompt,
            cronExpression: parsed.cronExpression,
            runAt: parsed.runAt,
            timezone: parsed.timezone,
            enabled: parsed.enabled,
            exactTiming: parsed.exactTiming,
            maxIterations: parsed.maxIterations,
            runtime: parsed.runtime,
            branch: parsed.branch,
            modelSelection,
          }),
        }),
      );
    }
    case "scuttle_delete_scheduled_task": {
      const parsed = Schema.decodeUnknownSync(TaskIdArgsSchema)(args);
      await Effect.runPromise(service.remove(ScheduledTaskId.make(parsed.taskId)));
      return { taskId: parsed.taskId, deleted: true };
    }
    case "scuttle_run_scheduled_task_now": {
      const parsed = Schema.decodeUnknownSync(TaskIdArgsSchema)(args);
      const taskId = ScheduledTaskId.make(parsed.taskId);
      assertTaskTarget(
        guard,
        await Effect.runPromise(service.get(taskId)),
        "running a scheduled task",
      );
      return await Effect.runPromise(service.runNow(taskId));
    }
    default:
      throw new Error(`Unknown schedule MCP tool: ${name}`);
  }
};
