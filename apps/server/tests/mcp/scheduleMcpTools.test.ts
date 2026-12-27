import { describe, expect, it } from "bun:test";
import type {
  CreateScheduledTaskInput,
  ModelSelection,
  ScheduledTask,
  ScheduledTaskRun,
  ThreadRuntime,
  UpdateScheduledTaskInput,
} from "@scuttle/contracts";
import {
  ProjectId,
  ProviderId,
  ScheduledTaskId,
  ScheduledTaskRunId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import type { AntigravityGuard } from "../../src/mcp/antigravityGuard.ts";
import { dispatchScheduleMcpTool } from "../../src/mcp/scheduleMcpTools.ts";
import type * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";

const ctx: McpSessionContext = {
  threadId: "thread-session",
  projectId: "project-session",
  createdAt: 0,
  lastSeenAt: 0,
};

const taskFixture: ScheduledTask = {
  id: ScheduledTaskId.make("task-1"),
  projectId: ProjectId.make("project-session"),
  name: "Nightly",
  prompt: "Run the checks",
  timezone: "UTC",
  enabled: true,
  exactTiming: false,
  runCount: 0,
  runtime: "local",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const runFixture: ScheduledTaskRun = {
  id: ScheduledTaskRunId.make("run-1"),
  taskId: taskFixture.id,
  status: "completed",
  startedAt: "2026-01-01T00:00:00.000Z",
};

interface Calls {
  readonly list: Array<ProjectId | undefined>;
  readonly create: Array<CreateScheduledTaskInput>;
  readonly update: Array<[ScheduledTaskId, UpdateScheduledTaskInput]>;
  readonly remove: Array<ScheduledTaskId>;
  readonly runNow: Array<ScheduledTaskId>;
}

const noCalls = (): Calls => ({ list: [], create: [], update: [], remove: [], runNow: [] });

const makeFakeService = () => {
  const calls = noCalls();
  const service: ScheduledTaskService.ScheduledTaskService["Service"] = {
    list: (projectId) => {
      calls.list.push(projectId);
      return Effect.succeed([taskFixture]);
    },
    create: (input) => {
      calls.create.push(input);
      return Effect.succeed(taskFixture);
    },
    update: (taskId, input) => {
      calls.update.push([taskId, input]);
      return Effect.succeed(taskFixture);
    },
    remove: (taskId) => {
      calls.remove.push(taskId);
      return Effect.void;
    },
    runNow: (taskId) => {
      calls.runNow.push(taskId);
      return Effect.succeed(runFixture);
    },
    get: () => Effect.succeed(taskFixture),
    listRuns: () => Effect.die("unused"),
    report: () => Effect.die("unused"),
    tick: () => Effect.die("unused"),
    webhookCredentials: () => Effect.die("unused"),
    triggerWebhook: () => Effect.die("unused"),
    acceptWebhook: () => Effect.die("unused"),
  };
  const guard: AntigravityGuard = {
    assertSelection: () => undefined,
    assertThread: () => undefined,
    assertDelegation: () => undefined,
  };
  const dispatch = (name: string, args: Record<string, unknown>) =>
    dispatchScheduleMcpTool(name, args, ctx, service, guard);
  return { calls, dispatch };
};

const required = { name: "Nightly", prompt: "Run the checks" };

const worktree: ThreadRuntime = "worktree";

const modelSelectionInput = {
  providerId: "provider-1",
  providerKind: "claude",
  model: "model-1",
};

const modelSelection: ModelSelection = {
  providerId: ProviderId.make("provider-1"),
  providerKind: "claude",
  model: "model-1",
};

describe("dispatchScheduleMcpTool scuttle_schedule_task", () => {
  it("sends only name, prompt, and the session projectId when no optional args are set", async () => {
    const { calls, dispatch } = makeFakeService();

    const result = await dispatch("scuttle_schedule_task", required);

    expect(result).toBe(taskFixture);
    expect(calls.create).toStrictEqual([
      { ...required, projectId: ProjectId.make("project-session") },
    ]);
  });

  it("prefers an explicit threadId when useCurrentThread is also true", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_schedule_task", {
      ...required,
      threadId: "thread-explicit",
      useCurrentThread: true,
    });

    expect(calls.create).toStrictEqual([
      {
        ...required,
        projectId: ProjectId.make("project-session"),
        threadId: ThreadId.make("thread-explicit"),
      },
    ]);
  });

  it("uses the session threadId when useCurrentThread is true without a threadId", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_schedule_task", { ...required, useCurrentThread: true });

    expect(calls.create).toStrictEqual([
      {
        ...required,
        projectId: ProjectId.make("project-session"),
        threadId: ThreadId.make("thread-session"),
      },
    ]);
  });

  it("omits threadId when useCurrentThread is false", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_schedule_task", { ...required, useCurrentThread: false });

    expect(calls.create).toStrictEqual([
      { ...required, projectId: ProjectId.make("project-session") },
    ]);
  });

  it("passes every optional field through when set, including an explicit projectId", async () => {
    const { calls, dispatch } = makeFakeService();
    const optional = {
      cronExpression: "0 * * * *",
      runAt: "2026-02-01T00:00:00.000Z",
      timezone: "Europe/Paris",
      enabled: false,
      exactTiming: true,
      maxIterations: 1,
      runtime: worktree,
      branch: "feature",
    };

    await dispatch("scuttle_schedule_task", {
      ...required,
      ...optional,
      projectId: "project-explicit",
    });

    expect(calls.create).toStrictEqual([
      { ...required, ...optional, projectId: ProjectId.make("project-explicit") },
    ]);
  });

  it("decodes modelSelection without an effort key when effort is not given", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_schedule_task", {
      ...required,
      modelSelection: modelSelectionInput,
    });

    expect(calls.create).toStrictEqual([
      { ...required, projectId: ProjectId.make("project-session"), modelSelection },
    ]);
  });

  it("includes effort in modelSelection when effort is given", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_schedule_task", {
      ...required,
      modelSelection: { ...modelSelectionInput, effort: "high" },
    });

    expect(calls.create).toStrictEqual([
      {
        ...required,
        projectId: ProjectId.make("project-session"),
        modelSelection: { ...modelSelection, effort: "high" },
      },
    ]);
  });
});

describe("dispatchScheduleMcpTool scuttle_list_scheduled_tasks", () => {
  it("lists every project and returns a null projectId when allProjects is true", async () => {
    const { calls, dispatch } = makeFakeService();

    const result = await dispatch("scuttle_list_scheduled_tasks", {
      allProjects: true,
      projectId: "project-explicit",
    });

    expect(calls.list).toStrictEqual([undefined]);
    expect(result).toStrictEqual({ projectId: null, tasks: [taskFixture] });
  });

  it("lists the session project when no args are set", async () => {
    const { calls, dispatch } = makeFakeService();
    const projectId = ProjectId.make("project-session");

    const result = await dispatch("scuttle_list_scheduled_tasks", {});

    expect(calls.list).toStrictEqual([projectId]);
    expect(result).toStrictEqual({ projectId, tasks: [taskFixture] });
  });

  it("lists the explicit project when projectId is given", async () => {
    const { calls, dispatch } = makeFakeService();
    const projectId = ProjectId.make("project-explicit");

    const result = await dispatch("scuttle_list_scheduled_tasks", {
      projectId: "project-explicit",
      allProjects: false,
    });

    expect(calls.list).toStrictEqual([projectId]);
    expect(result).toStrictEqual({ projectId, tasks: [taskFixture] });
  });
});

describe("dispatchScheduleMcpTool scuttle_update_scheduled_task", () => {
  const taskId = ScheduledTaskId.make("task-1");

  it("sends an empty patch when only taskId is given", async () => {
    const { calls, dispatch } = makeFakeService();

    const result = await dispatch("scuttle_update_scheduled_task", { taskId: "task-1" });

    expect(result).toBe(taskFixture);
    expect(calls.update).toStrictEqual([[taskId, {}]]);
  });

  it("passes every field through when set", async () => {
    const { calls, dispatch } = makeFakeService();
    const patch = {
      name: "Renamed",
      prompt: "New prompt",
      cronExpression: "0 0 * * *",
      runAt: "2026-02-01T00:00:00.000Z",
      timezone: "Europe/Paris",
      enabled: false,
      exactTiming: true,
      maxIterations: 3,
      runtime: worktree,
      branch: "feature",
    };

    await dispatch("scuttle_update_scheduled_task", {
      taskId: "task-1",
      ...patch,
      modelSelection: { ...modelSelectionInput, effort: "low" },
    });

    expect(calls.update).toStrictEqual([
      [taskId, { ...patch, modelSelection: { ...modelSelection, effort: "low" } }],
    ]);
  });

  it("passes null modelSelection through so the selection is cleared", async () => {
    const { calls, dispatch } = makeFakeService();

    await dispatch("scuttle_update_scheduled_task", { taskId: "task-1", modelSelection: null });

    expect(calls.update).toStrictEqual([[taskId, { modelSelection: null }]]);
  });

  it("passes null through when nullable fields are set to null", async () => {
    const { calls, dispatch } = makeFakeService();
    const cleared = { cronExpression: null, runAt: null, maxIterations: null, branch: null };

    await dispatch("scuttle_update_scheduled_task", { taskId: "task-1", ...cleared });

    expect(calls.update).toStrictEqual([[taskId, cleared]]);
  });
});

describe("dispatchScheduleMcpTool delete and run now", () => {
  it("removes the task and reports it deleted when delete is called", async () => {
    const { calls, dispatch } = makeFakeService();

    const result = await dispatch("scuttle_delete_scheduled_task", { taskId: "task-1" });

    expect(calls.remove).toStrictEqual([ScheduledTaskId.make("task-1")]);
    expect(result).toStrictEqual({ taskId: "task-1", deleted: true });
  });

  it("returns the runNow result when run now is called", async () => {
    const { calls, dispatch } = makeFakeService();

    const result = await dispatch("scuttle_run_scheduled_task_now", { taskId: "task-1" });

    expect(calls.runNow).toStrictEqual([ScheduledTaskId.make("task-1")]);
    expect(result).toBe(runFixture);
  });
});

describe("dispatchScheduleMcpTool rejections", () => {
  const longName = "n".repeat(161);
  const badProvider = { ...modelSelectionInput, providerKind: "not-a-provider" };

  it.each([
    [
      "create name is over 160 chars",
      "scuttle_schedule_task",
      { ...required, name: longName },
      "name",
    ],
    [
      "create maxIterations is 0",
      "scuttle_schedule_task",
      { ...required, maxIterations: 0 },
      "maxIterations",
    ],
    [
      "create providerKind is unknown",
      "scuttle_schedule_task",
      { ...required, modelSelection: badProvider },
      "providerKind",
    ],
    [
      "update name is over 160 chars",
      "scuttle_update_scheduled_task",
      { taskId: "task-1", name: longName },
      "name",
    ],
    [
      "update maxIterations is 0",
      "scuttle_update_scheduled_task",
      { taskId: "task-1", maxIterations: 0 },
      "maxIterations",
    ],
    [
      "update providerKind is unknown",
      "scuttle_update_scheduled_task",
      { taskId: "task-1", modelSelection: badProvider },
      "providerKind",
    ],
    ["update taskId is empty", "scuttle_update_scheduled_task", { taskId: "" }, "taskId"],
    ["delete taskId is empty", "scuttle_delete_scheduled_task", { taskId: "" }, "taskId"],
    ["run now taskId is empty", "scuttle_run_scheduled_task_now", { taskId: "" }, "taskId"],
  ])("rejects without calling the service when %s", async (_condition, tool, args, field) => {
    const { calls, dispatch } = makeFakeService();

    await expect(dispatch(tool, args)).rejects.toThrow(field);
    expect(calls).toStrictEqual(noCalls());
  });

  it("rejects without calling the service when the tool is unknown", async () => {
    const { calls, dispatch } = makeFakeService();

    await expect(dispatch("scuttle_unknown_tool", {})).rejects.toThrow(
      "Unknown schedule MCP tool: scuttle_unknown_tool",
    );
    expect(calls).toStrictEqual(noCalls());
  });
});
