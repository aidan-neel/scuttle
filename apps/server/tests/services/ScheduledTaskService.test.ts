import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type {
  CreateThreadInput,
  Project,
  SendTurnInput,
  ServerPushEvent,
  Thread,
  TurnOrigin,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import { makeAntigravityGuard } from "../../src/mcp/antigravityGuard.ts";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { SCHEDULE_MCP_TOOLS, dispatchScheduleMcpTool } from "../../src/mcp/scheduleMcpTools.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { handleScheduleApiRequest } from "../../src/scheduleRoutes.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import {
  computeNextCronRun,
  describeCronExpression,
  parseCronExpression,
} from "../../src/services/schedule/cronParser.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";

const makeHarness = (initialNow = new Date("2026-06-01T12:00:00.000Z")) => {
  let currentNow = initialNow;
  let failThreadDispatch = false;
  let boundDb: Database | null = null;
  const createdThreads: CreateThreadInput[] = [];
  const dispatchedTurns: Array<{
    readonly threadId: ThreadId;
    readonly input: SendTurnInput;
    readonly origin: TurnOrigin | undefined;
  }> = [];
  const storedThreads = new Map<string, Thread>();

  const project: Project = {
    id: ProjectId.make("proj-1"),
    name: "scuttle",
    path: "/tmp/scuttle",
    isGitRepo: true,
    defaultBranch: "main",
    createdAt: initialNow.toISOString(),
    updatedAt: initialNow.toISOString(),
  };

  const persistFakeThread = (
    id: ThreadId,
    title: string,
    branch: string,
    modelSelection: Thread["modelSelection"],
  ): Thread => {
    const thread = insertThreadRow(boundDb!, {
      id,
      projectId: project.id,
      projectName: project.name,
      title,
      runtime: "local",
      branch,
      cwd: project.path,
      modelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      now: currentNow.toISOString(),
    })!;
    storedThreads.set(id, thread);
    return thread;
  };

  const unused = () => Effect.die("unused");
  const configLayer = ServerConfig.layer({ dbPath: ":memory:", seedCwdProject: false });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const eventBusLayer = EventBus.layer;
  const projectLayer = Layer.succeed(ProjectService.ProjectService, {
    list: () => Effect.succeed([project]),
    get: (id) =>
      id === project.id
        ? Effect.succeed(project)
        : Effect.fail(
            new ProjectService.ProjectServiceError({ detail: `Project "${id}" was not found.` }),
          ),
    create: unused,
    update: unused,
    remove: unused,
    listBranches: unused,
    touchActivity: () => Effect.void,
    listDirectory: unused,
  });
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const threadLayer = Layer.succeed(ThreadService.ThreadService, {
    list: () => Effect.succeed([...storedThreads.values()]),
    getDetail: (threadId) => {
      const thread = storedThreads.get(threadId);
      return thread
        ? Effect.succeed({ thread, turns: [] })
        : Effect.fail(
            new ThreadService.ThreadServiceError({ detail: `Thread "${threadId}" was not found.` }),
          );
    },
    create: (input) => {
      if (failThreadDispatch)
        return Effect.fail(new ThreadService.ThreadServiceError({ detail: "Provider crashed." }));
      createdThreads.push(input);
      const id = ThreadId.make(`thread-${createdThreads.length}`);
      return Effect.succeed({
        thread: persistFakeThread(
          id,
          input.title ?? "Scheduled",
          input.branch,
          input.modelSelection,
        ),
        turns: [],
      });
    },
    createIdle: unused,
    sendTurn: unused,
    dispatchTurn: (threadId, input, opts) => {
      if (failThreadDispatch)
        return Effect.fail(new ThreadService.ThreadServiceError({ detail: "Dispatch failed." }));
      dispatchedTurns.push({ threadId, input, origin: opts?.origin });
      return Effect.succeed({
        kind: "started",
        turn: {
          id: TurnId.make(crypto.randomUUID()),
          threadId,
          ...(opts?.origin ? { origin: opts.origin } : {}),
          userMessage: input.prompt,
          assistantMessage: "",
          thinkingText: "",
          status: "running",
          startedAt: currentNow.toISOString(),
          modelSelection: input.modelSelection ?? {
            providerId: ProviderId.make("claude"),
            providerKind: "claude",
            model: "claude-opus-5-5",
          },
          activities: [],
          approvals: [],
        },
      });
    },
    interrupt: unused,
    settle: unused,
    compact: unused,
    rewindThread: unused,
    listQueuedTurns: unused,
    editQueuedTurn: unused,
    cancelQueuedTurn: unused,
    promoteQueuedTurn: unused,
    steerRun: unused,
    listVisualizations: unused,
    update: unused,
    remove: unused,
    respondApproval: unused,
    askUser: unused,
  });

  const scheduleLayer = ScheduledTaskService.layer({
    enableScheduler: false,
    now: () => currentNow,
  }).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(threadLayer),
  );

  const seedProjectRow = (db: Database) => {
    boundDb = db;
    const iso = currentNow.toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'main', ?, ?)`,
    ).run(project.id, project.name, project.path, iso, iso);
  };

  return {
    appLayer: Layer.mergeAll(
      configLayer,
      sqliteLayer,
      eventBusLayer,
      projectLayer,
      providerLayer,
      threadLayer,
      scheduleLayer,
    ),
    project,
    createdThreads,
    dispatchedTurns,
    setNow: (next: Date) => {
      currentNow = next;
    },
    setFailDispatch: (fail: boolean) => {
      failThreadDispatch = fail;
    },
    seedProjectRow,
    seedExistingThread: (db: Database, threadId = ThreadId.make("existing-thread-1")) => {
      seedProjectRow(db);
      return persistFakeThread(threadId, "Existing Thread", "main", {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "claude-opus-5-5",
      });
    },
  };
};

describe("cronParser", () => {
  it("parses steps, ranges, stepped ranges, lists, Sunday 0/7, and presets", () => {
    const step = parseCronExpression("*/15 9-17 1,15 1-12/3 0,7");
    expect(step.minute.values).toEqual([0, 15, 30, 45]);
    expect(step.hour.values).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(step.dayOfMonth.values).toEqual([1, 15]);
    expect(step.month.values).toEqual([1, 4, 7, 10]);
    expect(step.dayOfWeek.values).toEqual([0]);

    const rangeStep = parseCronExpression("5-20/5 * * * 5-7");
    expect(rangeStep.minute.values).toEqual([5, 10, 15, 20]);
    expect(rangeStep.dayOfWeek.values).toEqual([0, 5, 6]);

    expect(parseCronExpression("@hourly").minute.values).toEqual([0]);
    expect(parseCronExpression("@daily").hour.values).toEqual([0]);
    expect(parseCronExpression("@weekly").dayOfWeek.values).toEqual([0]);
    expect(parseCronExpression("@monthly").dayOfMonth.values).toEqual([1]);
  });

  it("rejects invalid cron expressions and impossible dates with descriptive errors", () => {
    const bad: ReadonlyArray<readonly [string, RegExp]> = [
      ["", /non-empty/i],
      ["@yearly", /Unknown cron preset/i],
      ["* * *", /Expected 5 cron fields/i],
      ["60 * * * *", /between 0 and 59/i],
      ["*/0 * * * *", /positive integer/i],
      ["20-10 * * * *", /cannot exceed end/i],
      ["1,,2 * * * *", /empty list item/i],
    ];
    for (const [expr, re] of bad) expect(() => parseCronExpression(expr)).toThrow(re);
    expect(() => computeNextCronRun("0 0 31 2 *", new Date("2026-01-01T00:00:00.000Z"))).toThrow(
      /within 4 years/i,
    );
  });

  it("computes next runs accurately and applies deterministic jitter when exactTiming is false", () => {
    const after = new Date("2026-06-01T12:03:10.000Z");
    expect(computeNextCronRun("*/5 * * * *", after, { exactTiming: true }).toISOString()).toBe(
      "2026-06-01T12:05:00.000Z",
    );

    const j1 = computeNextCronRun("*/5 * * * *", after, { exactTiming: false, seedKey: "task-a" });
    const j2 = computeNextCronRun("*/5 * * * *", after, { exactTiming: false, seedKey: "task-a" });
    const j3 = computeNextCronRun("*/5 * * * *", after, { exactTiming: false, seedKey: "task-b" });
    expect(j1.getTime()).toBe(j2.getTime());
    expect(j1.getUTCSeconds()).toBeGreaterThanOrEqual(0);
    expect(j1.getUTCSeconds()).toBeLessThanOrEqual(45);
    expect(j1.getTime()).not.toBe(j3.getTime());

    const ny = computeNextCronRun("0 9 * * *", new Date("2026-06-01T12:00:00.000Z"), {
      exactTiming: true,
      timezone: "America/New_York",
    });
    expect(ny.toISOString()).toBe("2026-06-01T13:00:00.000Z");
  });

  it("produces clean human descriptions", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["@hourly", "Every hour"],
      ["@daily", "Every day at 00:00"],
      ["@weekly", "Every Sunday at 00:00"],
      ["@monthly", "Monthly on day 1 at 00:00"],
      ["*/10 * * * *", "Every 10 minutes"],
      ["30 14 * * 1-5", "Every Monday, Tuesday, Wednesday, Thursday, Friday at 14:30"],
    ];
    for (const [expr, expected] of cases) expect(describeCronExpression(expr)).toBe(expected);
  });
});

describe("ScheduledTaskService", () => {
  it("validates inputs, supports CRUD, pause/resume, and emits EventBus notifications", async () => {
    const h = makeHarness();
    const events: ServerPushEvent[] = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        (yield* EventBus.EventBus).subscribe((ev) => events.push(ev));
        const svc = yield* ScheduledTaskService.ScheduledTaskService;

        expect(
          (yield* svc
            .create({ projectId: h.project.id, name: "Bad", prompt: "Do" })
            .pipe(Effect.exit))._tag,
        ).toBe("Failure");
        expect(
          (yield* svc
            .create({
              projectId: h.project.id,
              name: "Bad",
              prompt: "Do",
              cronExpression: "99 * * * *",
            })
            .pipe(Effect.exit))._tag,
        ).toBe("Failure");

        const created = yield* svc.create({
          projectId: h.project.id,
          name: "Hourly check",
          prompt: "Inspect status",
          cronExpression: "@hourly",
          exactTiming: true,
        });
        expect(created.nextRunAt).toBe("2026-06-01T13:00:00.000Z");
        expect((yield* svc.list(h.project.id)).map((t) => t.id)).toEqual([created.id]);

        const paused = yield* svc.update(created.id, { enabled: false });
        expect(paused.enabled).toBe(false);
        expect(paused.nextRunAt).toBeUndefined();

        h.setNow(new Date("2026-06-01T14:00:00.000Z"));
        expect(yield* svc.tick()).toHaveLength(0);

        const resumed = yield* svc.update(created.id, { enabled: true });
        expect(resumed.enabled).toBe(true);
        expect(resumed.nextRunAt).toBe("2026-06-01T15:00:00.000Z");

        yield* svc.remove(created.id);
        expect(events.some((e) => e.kind === "schedule.updated")).toBe(true);
        expect(events.some((e) => e.kind === "schedule.deleted" && e.taskId === created.id)).toBe(
          true,
        );
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("auto-disables one-shot runAt tasks and enforces maxIterations and tick idempotency", async () => {
    const h = makeHarness();

    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;

        const oneShot = yield* svc.create({
          projectId: h.project.id,
          name: "One-shot",
          prompt: "Check deployment",
          runAt: "2026-06-01T12:05:00.000Z",
        });
        const capped = yield* svc.create({
          projectId: h.project.id,
          name: "Capped",
          prompt: "Poll build",
          cronExpression: "*/5 * * * *",
          exactTiming: true,
          maxIterations: 2,
        });

        h.setNow(new Date("2026-06-01T12:05:00.000Z"));
        const [r1, r2] = yield* Effect.all([svc.tick(), svc.tick()], { concurrency: "unbounded" });
        expect(r1.length + r2.length).toBe(2);
        expect(h.createdThreads).toHaveLength(2);
        expect(h.createdThreads[0]?.branch).toBe("main");

        const afterOneShot = yield* svc.get(oneShot.id);
        expect(afterOneShot.enabled).toBe(false);
        expect(afterOneShot.runCount).toBe(1);
        expect(afterOneShot.nextRunAt).toBeUndefined();
        expect(afterOneShot.lastStatus).toBe("completed");

        expect((yield* svc.get(capped.id)).nextRunAt).toBe("2026-06-01T12:10:00.000Z");

        h.setNow(new Date("2026-06-01T12:10:00.000Z"));
        expect(yield* svc.tick()).toHaveLength(1);
        const afterMax = yield* svc.get(capped.id);
        expect(afterMax.enabled).toBe(false);
        expect(afterMax.runCount).toBe(2);

        h.setNow(new Date("2026-06-01T12:15:00.000Z"));
        expect(yield* svc.tick()).toHaveLength(0);
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("dispatches to existing threadId on runNow, records run history, and captures failures", async () => {
    const h = makeHarness();

    await Effect.runPromise(
      Effect.gen(function* () {
        const existingThread = h.seedExistingThread((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;

        const task = yield* svc.create({
          projectId: h.project.id,
          threadId: existingThread.id,
          name: "Thread ping",
          prompt: "Summarize diff",
          cronExpression: "0 * * * *",
        });

        const okRun = yield* svc.runNow(task.id);
        expect(okRun.status).toBe("completed");
        expect(okRun.threadId).toBe(existingThread.id);
        expect(h.dispatchedTurns[0]?.origin).toBe("system");

        h.setFailDispatch(true);
        const failedRun = yield* svc.runNow(task.id);
        expect(failedRun.status).toBe("failed");
        expect(failedRun.error).toContain("Dispatch failed");

        expect((yield* svc.listRuns(task.id)).map((r) => r.id)).toEqual([failedRun.id, okRun.id]);
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("handles HTTP routes and MCP schedule tools", async () => {
    const h = makeHarness();
    const callRoute = (method: string, path: string, body?: unknown) => {
      const req = new Request(`http://localhost${path}`, {
        method,
        ...(body !== undefined
          ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
          : {}),
      });
      return handleScheduleApiRequest(req, new URL(req.url));
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const existingThread = h.seedExistingThread(db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const postRes = yield* callRoute("POST", "/api/schedules", {
          projectId: h.project.id,
          name: "HTTP Task",
          prompt: "Run checks",
          cronExpression: "@daily",
        });
        expect(postRes?.status).toBe(201);
        const createdId = String(
          Reflect.get(Object(yield* Effect.promise(() => postRes!.json())), "id"),
        );

        expect((yield* callRoute("POST", `/api/schedules/${createdId}/run`))?.status).toBe(200);
        const runsRes = yield* callRoute("GET", `/api/schedules/${createdId}/runs`);
        expect(runsRes?.status).toBe(200);
        const runsBody = yield* Effect.promise(() => runsRes!.json());
        expect(Array.isArray(runsBody) ? runsBody : []).toHaveLength(1);
        expect(
          (yield* callRoute("PATCH", `/api/schedules/${createdId}`, { enabled: false }))?.status,
        ).toBe(200);
        expect((yield* callRoute("DELETE", `/api/schedules/${createdId}`))?.status).toBe(204);
        expect((yield* callRoute("GET", `/api/schedules/${createdId}`))?.status).toBe(404);

        expect(SCHEDULE_MCP_TOOLS).toHaveLength(5);
        const reg = makeMcpSessionRegistry();
        const sessionCtx = reg.verifyAuthorization(
          reg.issueToken({ threadId: existingThread.id, projectId: h.project.id })
            .authorizationHeader,
        )!;
        const guard = makeAntigravityGuard(db, sessionCtx);
        const callMcp = (name: string, args: Record<string, unknown>) =>
          Effect.promise(() => dispatchScheduleMcpTool(name, args, sessionCtx, svc, guard));
        const field = (obj: unknown, key: string) => Reflect.get(Object(obj), key);
        const mcpCreated = yield* callMcp("scuttle_schedule_task", {
          name: "MCP Job",
          prompt: "Check PRs",
          cronExpression: "*/15 * * * *",
          useCurrentThread: true,
        });
        const mcpId = String(field(mcpCreated, "id"));
        expect(field(mcpCreated, "threadId")).toBe(existingThread.id);
        const mcpTasks = field(yield* callMcp("scuttle_list_scheduled_tasks", {}), "tasks");
        expect(Array.isArray(mcpTasks) ? mcpTasks : []).toHaveLength(1);
        expect(
          field(
            yield* callMcp("scuttle_update_scheduled_task", { taskId: mcpId, enabled: false }),
            "enabled",
          ),
        ).toBe(false);
        expect(
          field(yield* callMcp("scuttle_run_scheduled_task_now", { taskId: mcpId }), "status"),
        ).toBe("completed");
        expect(
          field(yield* callMcp("scuttle_delete_scheduled_task", { taskId: mcpId }), "deleted"),
        ).toBe(true);
      }).pipe(Effect.provide(h.appLayer)),
    );
  });
});
