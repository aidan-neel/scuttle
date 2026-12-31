import type { Database } from "bun:sqlite";
import { unlimitedRuns } from "./unlimitedRuns.ts";
import { unusedThreadHost } from "./unusedThreadHost.ts";
import type {
  CreateThreadInput,
  Project,
  SendTurnInput,
  Thread,
  ThreadTurn,
  TurnOrigin,
  TurnStatus,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";
import { insertTurnRow } from "../../src/services/turnQueries.ts";

export const makeScheduleHarness = (initialNow = new Date("2026-06-01T12:00:00.000Z")) => {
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
  const startedTurns: ThreadTurn[] = [];
  let finishOnStart: TurnStatus | null = null;

  const project: Project = {
    id: ProjectId.make("proj-1"),
    name: "scuttle",
    path: "/tmp/scuttle",
    isGitRepo: true,
    isScratch: false,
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

  const startTurn = (
    threadId: ThreadId,
    prompt: string,
    origin: TurnOrigin | undefined,
    modelSelection: Thread["modelSelection"] | undefined,
  ): ThreadTurn => {
    const turn: ThreadTurn = {
      id: TurnId.make(crypto.randomUUID()),
      threadId,
      ...(origin ? { origin } : {}),
      userMessage: prompt,
      assistantMessage: "",
      thinkingText: "",
      status: "running",
      startedAt: currentNow.toISOString(),
      modelSelection: modelSelection ?? {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "claude-opus-5-5",
      },
      activities: [],
      approvals: [],
    };
    startedTurns.push(turn);
    insertTurnRow(boundDb!, startedTurns.length, turn);
    if (finishOnStart !== null) {
      boundDb!
        .query("UPDATE turns SET status = ?, completed_at = ?, error = ? WHERE id = ?")
        .run(finishOnStart, currentNow.toISOString(), "Provider exited early.", turn.id);
    }
    return turn;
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
    ensureScratch: unused,
    update: unused,
    remove: unused,
    listBranches: unused,
    invalidateBranches: Effect.void,
    touchActivity: () => Effect.void,
    listDirectory: unused,
  });
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const threadLayer = Layer.succeed(ThreadService.ThreadService, {
    localThreadHost: unusedThreadHost,
    runs: unlimitedRuns,
    settleHandoffs: () => Effect.die("unused"),
    list: () => Effect.succeed([...storedThreads.values()]),
    listPage: (options) =>
      Effect.succeed(
        [...storedThreads.values()]
          .filter(
            (thread) => options.projectId === undefined || thread.projectId === options.projectId,
          )
          .slice(0, options.limit),
      ),
    readTurnWindow: (threadId) => {
      const thread = storedThreads.get(threadId);
      return thread
        ? Effect.succeed({ thread, turns: [], toolActivityCounts: new Map<string, number>() })
        : Effect.fail(
            new ThreadService.ThreadServiceError({ detail: `Thread "${threadId}" was not found.` }),
          );
    },
    listLive: () => Effect.succeed([]),
    hasActiveRuns: () => Effect.succeed(false),
    get: (threadId) => {
      const thread = storedThreads.get(threadId);
      return thread
        ? Effect.succeed(thread)
        : Effect.fail(
            new ThreadService.ThreadServiceError({ detail: `Thread "${threadId}" was not found.` }),
          );
    },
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
      const thread = persistFakeThread(
        id,
        input.title ?? "Scheduled",
        input.branch,
        input.modelSelection,
      );
      return Effect.succeed({
        thread,
        turns: [startTurn(id, input.prompt, "user", input.modelSelection)],
      });
    },
    createIdle: unused,
    sendTurn: unused,
    turnState: () => "free",
    dispatchTurn: (threadId, input, opts) => {
      if (failThreadDispatch)
        return Effect.fail(new ThreadService.ThreadServiceError({ detail: "Dispatch failed." }));
      dispatchedTurns.push({ threadId, input, origin: opts?.origin });
      return Effect.succeed({
        kind: "started",
        turn: startTurn(threadId, input.prompt, opts?.origin, input.modelSelection),
      });
    },
    interrupt: unused,
    settle: unused,
    rename: unused,
    clear: unused,
    compact: unused,
    moveEnvironment: unused,
    previewEnvironmentMove: () => Effect.die("unused"),
    queueEnvironmentMove: unused,
    rewindThread: unused,
    rewindPreflight: unused,
    listQueuedTurns: unused,
    editQueuedTurn: unused,
    cancelQueuedTurn: unused,
    promoteQueuedTurn: unused,
    steerRun: unused,
    listVisualizations: unused,
    update: unused,
    remove: unused,
    removeInBackground: unused,
    cleanupsSettled: unused(),
    respondApproval: unused,
    askUser: unused,
    sendToUser: () => Effect.succeed(false),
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
    startedTurns,
    finishTurnsOnStart: (status: TurnStatus | null) => {
      finishOnStart = status;
    },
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
