import { Database } from "bun:sqlite";
import { unlimitedRuns } from "./unlimitedRuns.ts";
import { unusedThreadHost } from "./unusedThreadHost.ts";
import { ForgeAccounts } from "../../src/services/gitForge/forgeAccounts.ts";
import type {
  ModelSelection,
  PrWatch,
  PrWatchUntil,
  QueuedTurn,
  ServerPushEvent,
  Thread,
  ThreadDetail,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "../../src/config.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import type { CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { ThreadServiceError } from "../../src/services/threadServiceTypes.ts";

export const PROJECT_ID = ProjectId.make("proj-pr-watch");
export const THREAD_ID = ThreadId.make("thread-pr-watch");
export const PR_URL = "https://github.com/acme/widgets/pull/42";

const seedDb = (db: Database): Thread => {
  const now = new Date().toISOString();
  const model: ModelSelection = {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  };
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'scuttle', '/tmp/scuttle', 1, 'main', ?, ?)",
  ).run(PROJECT_ID, now, now);
  db.prepare(
    "INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, ?, 'scuttle', 'PR Babysit', 'local', 'feat/pr', '/tmp/scuttle', 'claude', 'claude', 'claude-sonnet-4-6', '{\"kind\":\"idle\"}', ?, ?)",
  ).run(THREAD_ID, PROJECT_ID, now, now);
  return {
    id: THREAD_ID,
    projectId: PROJECT_ID,
    projectName: "scuttle",
    title: "PR Babysit",
    runtime: "local",
    branch: "feat/pr",
    cwd: "/tmp/scuttle",
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    status: { kind: "idle" },
    createdAt: now,
    updatedAt: now,
  };
};

interface Wake {
  readonly threadId: ThreadId;
  readonly prompt: string;
  readonly mode: string | undefined;
}

const mockThreadLayer = (
  db: Database,
  thread: Thread,
  dispatched: Wake[],
  dispatchFailure?: () => string | undefined,
) => {
  const unused = () => Effect.fail(new ThreadServiceError({ detail: "unused" }));
  const detail: ThreadDetail = {
    thread,
    turns: [],
    checkpoints: [],
    queuedTurns: [],
    visualizations: [],
  };
  return Layer.succeed(ThreadService.ThreadService, {
    localThreadHost: unusedThreadHost,
    runs: unlimitedRuns,
    settleHandoffs: () => Effect.die("unused"),
    list: () => Effect.succeed([thread]),
    listPage: () => Effect.succeed([thread]),
    readTurnWindow: () =>
      Effect.succeed({ thread, turns: [], toolActivityCounts: new Map<string, number>() }),
    listLive: () => Effect.succeed([]),
    hasActiveRuns: () => Effect.succeed(false),
    get: (id) =>
      id === thread.id
        ? Effect.succeed(thread)
        : Effect.fail(new ThreadServiceError({ detail: "missing" })),
    getDetail: (id) =>
      id === thread.id
        ? Effect.succeed(detail)
        : Effect.fail(new ThreadServiceError({ detail: "missing" })),
    turnState: () => "free",
    dispatchTurn: (threadId, input) => {
      const failure = dispatchFailure?.();
      if (failure !== undefined) return Effect.fail(new ThreadServiceError({ detail: failure }));
      return Effect.sync(() => {
        if (
          !db.query<{ id: string }, [string]>("SELECT id FROM threads WHERE id = ?").get(threadId)
        )
          throw new ThreadServiceError({ detail: "missing" });
        dispatched.push({ threadId, prompt: input.prompt, mode: input.mode });
        const now = new Date().toISOString();
        const queuedTurn: QueuedTurn = {
          id: crypto.randomUUID(),
          threadId,
          prompt: input.prompt,
          position: dispatched.length,
          status: "queued",
          createdAt: now,
          updatedAt: now,
        };
        return { kind: "queued" as const, queuedTurn };
      });
    },
    create: unused,
    createIdle: unused,
    sendTurn: unused,
    interrupt: unused,
    settle: unused,
    rename: unused,
    clear: unused,
    compact: unused,
    moveEnvironment: () => Effect.die("unused"),
    previewEnvironmentMove: () => Effect.die("unused"),
    queueEnvironmentMove: () => Effect.die("unused"),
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
    removeInBackground: () => Effect.die("unused"),
    cleanupsSettled: Effect.die("unused"),
    respondApproval: unused,
    askUser: unused,
    sendToUser: () => Effect.succeed(false),
  });
};

type CliReply = { readonly exitCode: number; readonly stdout: string; readonly stderr?: string };

export const withHarness = async (
  handler: (argv: ReadonlyArray<string>) => CliReply,
  fn: (h: {
    readonly db: Database;
    readonly dispatched: Wake[];
    readonly events: ServerPushEvent[];
    readonly cliCalls: Array<ReadonlyArray<string>>;
    readonly run: <A, E>(e: Effect.Effect<A, E, PrWatchService.PrWatchService>) => Promise<A>;
    readonly svc: PrWatchService.PrWatchService["Service"];
    readonly watchAndPoll: (url: string, until?: PrWatchUntil) => Promise<PrWatch>;
    readonly poll: (id: PrWatchId) => Promise<PrWatch>;
    readonly makeFreshRuntime: () => ManagedRuntime.ManagedRuntime<
      PrWatchService.PrWatchService,
      never
    >;
  }) => Promise<void>,
  options?: {
    readonly dispatchFailure?: () => string | undefined;
    /** Answers the comparison with the base branch, which is up to date by default. */
    readonly compare?: () => CliReply;
  },
) => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  const thread = seedDb(db);
  const dispatched: Wake[] = [];
  const events: ServerPushEvent[] = [];
  const cliCalls: Array<ReadonlyArray<string>> = [];
  const runner: CommandRunner = (argv) =>
    Effect.sync(() => {
      cliCalls.push(argv);
      const r = argv.some((arg) => arg.includes("/compare/"))
        ? (options?.compare?.() ?? { exitCode: 0, stdout: '{"behind_by":0}' })
        : handler(argv);
      return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? "", timedOut: false };
    });

  const buildLayer = () => {
    const sql = Layer.succeed(Sqlite.SqliteDatabase, { db, ping: () => Effect.succeed(true) });
    const bus = EventBus.layer;
    const git = GitService.layer;
    const proj = ProjectService.layer.pipe(
      Layer.provide(ServerConfig.layer({ dbPath: ":memory:" })),
      Layer.provide(sql),
      Layer.provide(git),
      Layer.provide(bus),
    );
    const pr = PrWatchService.layer({
      runner,
      enablePolling: false,
      mergeabilityRetry: { times: 1, delayMs: 0 },
    }).pipe(
      Layer.provide(
        Layer.succeed(ForgeAccounts, {
          get: () => null,
          list: () => [],
          save: () => undefined,
          remove: () => undefined,
        }),
      ),
      Layer.provide(sql),
      Layer.provide(bus),
      Layer.provide(mockThreadLayer(db, thread, dispatched, options?.dispatchFailure)),
      Layer.provide(proj),
      Layer.provide(git),
    );
    return Layer.mergeAll(sql, bus, pr);
  };

  const runtime = ManagedRuntime.make(buildLayer());
  runtime.runSync(
    Effect.map(EventBus.EventBus, (bus) =>
      bus.subscribe((e) => {
        if (e.kind === "prWatch.updated" || e.kind === "prWatch.deleted") events.push(e);
      }),
    ),
  );
  const svc = runtime.runSync(PrWatchService.PrWatchService);
  const run = <A, E>(e: Effect.Effect<A, E, PrWatchService.PrWatchService>) =>
    runtime.runPromise(e);
  const poll = (id: PrWatchId) => run(svc.pollOne(id));
  const watchAndPoll = (url: string, until?: PrWatchUntil) =>
    run(
      Effect.flatMap(svc.watch({ threadId: THREAD_ID, url, ...(until ? { until } : {}) }), (w) =>
        svc.pollOne(w.id),
      ),
    );
  try {
    await fn({
      db,
      dispatched,
      events,
      cliCalls,
      run,
      svc,
      poll,
      watchAndPoll,
      makeFreshRuntime: () => ManagedRuntime.make(buildLayer()),
    });
  } finally {
    await runtime.dispose();
  }
};

export const ghCheck = (
  name: string,
  status: string,
  conclusion: string | null,
  runId?: string,
) => ({
  name,
  status,
  conclusion,
  ...(runId ? { detailsUrl: `https://github.com/acme/widgets/actions/runs/${runId}/job/1` } : {}),
});
export const makeGhPr = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    number: 42,
    title: "feat: add PR watch",
    url: PR_URL,
    state: "OPEN",
    isDraft: false,
    headRefOid: "abc1234567890",
    headRefName: "feat/pr",
    baseRefName: "main",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    statusCheckRollup: [ghCheck("typecheck", "COMPLETED", "SUCCESS", "9001")],
    comments: [],
    reviews: [],
    updatedAt: "2026-11-27T12:00:00Z",
    ...overrides,
  });
