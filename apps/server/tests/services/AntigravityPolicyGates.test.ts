import { describe, expect, it } from "bun:test";
import type { ProviderSnapshot, Thread, ThreadDetail } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import {
  allowsUnattendedAntigravity,
  checkAntigravityAutomationByProviderId,
} from "../../src/providers/antigravityPolicy.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { ThreadServiceError } from "../../src/services/threadServiceTypes.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";

describe("Antigravity unattended policy gates", () => {
  it("blocks scheduled tasks and PR watches on consumer oauth-personal Antigravity and allows gemini-api-key", async () => {
    const now = new Date("2026-11-29T00:00:00.000Z");
    const projectId = ProjectId.make("proj-policy");
    const consumerThreadId = ThreadId.make("thread-consumer-agy");
    const apiThreadId = ThreadId.make("thread-api-agy");
    const configLayer = ServerConfig.layer({ dbPath: ":memory:", seedCwdProject: false });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
    const eventBusLayer = EventBus.layer;

    const project = {
      id: projectId,
      name: "scuttle",
      path: "/tmp/scuttle",
      isGitRepo: true,
      isScratch: false,
      defaultBranch: "main",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    const consumerThread: Thread = {
      id: consumerThreadId,
      projectId,
      projectName: "scuttle",
      title: "Consumer AGY",
      runtime: "local",
      branch: "main",
      cwd: "/tmp/scuttle",
      modelSelection: {
        providerId: ProviderId.make("antigravity"),
        providerKind: "antigravity",
        model: "gemini-4-neon",
      },
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    const apiThread: Thread = {
      ...consumerThread,
      id: apiThreadId,
      title: "API AGY",
      modelSelection: {
        providerId: ProviderId.make("antigravity-api"),
        providerKind: "antigravity",
        model: "gemini-4-neon",
      },
    };
    const snapshots: ReadonlyArray<ProviderSnapshot> = [
      {
        id: ProviderId.make("antigravity"),
        kind: "antigravity",
        name: "Antigravity",
        enabled: true,
        status: "ready",
        binaryPath: "",
        launchArgs: "",
        models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isDefault: true, efforts: [] }],
        checkedAt: now.toISOString(),
      },
      {
        id: ProviderId.make("antigravity-api"),
        kind: "antigravity",
        name: "Antigravity API",
        enabled: true,
        status: "ready",
        binaryPath: "",
        launchArgs: "",
        authMethod: "gemini-api-key",
        models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isDefault: true, efforts: [] }],
        checkedAt: now.toISOString(),
      },
    ];

    const unused = () => Effect.die("unused");
    const detailOf = (t: Thread): ThreadDetail => ({
      thread: t,
      turns: [],
      checkpoints: [],
      queuedTurns: [],
      visualizations: [],
    });
    const projectLayer = Layer.succeed(ProjectService.ProjectService, {
      list: () => Effect.succeed([project]),
      get: () => Effect.succeed(project),
      create: unused,
      ensureScratch: unused,
      update: unused,
      remove: unused,
      listBranches: unused,
      touchActivity: () => Effect.void,
      listDirectory: unused,
    });
    const providerLayer = Layer.succeed(ProviderService.ProviderService, {
      listSnapshots: () => Effect.succeed(snapshots),
      getConfig: unused,
      refreshAll: unused,
      refreshOne: unused,
      updateConfig: unused,
      createInstance: unused,
      deleteInstance: unused,
      listAcpRegistry: unused,
      getAcpRegistryIcon: unused,
      installAcpAgent: unused,
      upgradeAcpInstance: unused,
    });
    const threadLayer = Layer.succeed(ThreadService.ThreadService, {
      list: () => Effect.succeed([consumerThread, apiThread]),
      listLive: () => Effect.succeed([]),
      getDetail: (id) =>
        id === consumerThreadId
          ? Effect.succeed(detailOf(consumerThread))
          : id === apiThreadId
            ? Effect.succeed(detailOf(apiThread))
            : Effect.fail(new ThreadServiceError({ detail: "missing" })),
      create: unused,
      createIdle: unused,
      update: unused,
      dispatchTurn: unused,
      sendTurn: unused,
      cancelQueuedTurn: unused,
      editQueuedTurn: unused,
      promoteQueuedTurn: unused,
      steerRun: unused,
      listQueuedTurns: unused,
      listVisualizations: unused,
      interrupt: unused,
      respondApproval: unused,
      askUser: unused,
      rewindThread: unused,
      rewindPreflight: unused,
      compact: unused,
      moveEnvironment: unused,
      settle: unused,
      rename: unused,
      remove: unused,
    });
    const gitLayer = GitService.layer;

    const scheduleLayer = ScheduledTaskService.layer({
      enableScheduler: false,
      now: () => now,
    }).pipe(
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
      Layer.provide(projectLayer),
      Layer.provide(providerLayer),
      Layer.provide(threadLayer),
    );
    const prWatchLayer = PrWatchService.layer({ enablePolling: false }).pipe(
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
      Layer.provide(projectLayer),
      Layer.provide(threadLayer),
      Layer.provide(gitLayer),
    );

    const testLayer = Layer.mergeAll(sqliteLayer, scheduleLayer, prWatchLayer);

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const schedules = yield* ScheduledTaskService.ScheduledTaskService;
        const prWatch = yield* PrWatchService.PrWatchService;

        db.prepare(
          "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'scuttle', '/tmp/scuttle', 1, 'main', ?, ?)",
        ).run(projectId, now.toISOString(), now.toISOString());
        db.prepare(
          "INSERT INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, auth_method, created_at, updated_at) VALUES ('antigravity', 'antigravity', 'Antigravity', 1, '', '', NULL, ?, ?)",
        ).run(now.toISOString(), now.toISOString());
        db.prepare(
          "INSERT INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, auth_method, created_at, updated_at) VALUES ('antigravity-api', 'antigravity', 'Antigravity API', 1, '', '', 'gemini-api-key', ?, ?)",
        ).run(now.toISOString(), now.toISOString());
        insertThreadRow(db, {
          id: consumerThreadId,
          projectId,
          projectName: "scuttle",
          title: "Consumer AGY",
          runtime: "local",
          branch: "main",
          cwd: "/tmp/scuttle",
          modelSelection: consumerThread.modelSelection,
          runtimeMode: "auto",
          interactionMode: "default",
          status: { kind: "idle" },
          now: now.toISOString(),
        });
        insertThreadRow(db, {
          id: apiThreadId,
          projectId,
          projectName: "scuttle",
          title: "API AGY",
          runtime: "local",
          branch: "main",
          cwd: "/tmp/scuttle",
          modelSelection: apiThread.modelSelection,
          runtimeMode: "auto",
          interactionMode: "default",
          status: { kind: "idle" },
          now: now.toISOString(),
        });

        expect(allowsUnattendedAntigravity({ kind: "antigravity" })).toBe(false);
        expect(
          allowsUnattendedAntigravity({ kind: "antigravity", authMethod: "gemini-api-key" }),
        ).toBe(true);
        expect(
          checkAntigravityAutomationByProviderId(db, "antigravity", "antigravity", "test"),
        ).toContain("oauth-personal");
        expect(
          checkAntigravityAutomationByProviderId(db, "antigravity-api", "antigravity", "test"),
        ).toBeNull();

        const consumerSchedule = yield* schedules
          .create({
            projectId,
            name: "Blocked Cron",
            prompt: "check repo",
            cronExpression: "0 9 * * *",
            modelSelection: consumerThread.modelSelection,
          })
          .pipe(Effect.result);
        expect(consumerSchedule._tag).toBe("Failure");

        const apiSchedule = yield* schedules.create({
          projectId,
          name: "Allowed Cron",
          prompt: "check repo",
          cronExpression: "0 9 * * *",
          modelSelection: apiThread.modelSelection,
        });
        expect(apiSchedule.name).toBe("Allowed Cron");

        const unpinned = yield* schedules.create({
          projectId,
          name: "Unpinned Cron",
          prompt: "check repo",
          cronExpression: "0 9 * * *",
        });
        const unpinnedRun = yield* schedules.runNow(unpinned.id);
        expect(unpinnedRun.status).toBe("failed");
        expect(unpinnedRun.error).toContain("non-Antigravity provider");

        const consumerWatch = yield* prWatch
          .watch({
            threadId: consumerThreadId,
            url: "https://github.com/acme/widgets/pull/10",
          })
          .pipe(Effect.result);
        expect(consumerWatch._tag).toBe("Failure");

        const apiWatch = yield* prWatch.watch({
          threadId: apiThreadId,
          url: "https://github.com/acme/widgets/pull/10",
        });
        expect(apiWatch.number).toBe(10);
      }).pipe(Effect.provide(testLayer)),
    );
  });
});
