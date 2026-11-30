import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Thread, ThreadStatus } from "@scuttle/contracts";
import { ProviderId, type ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { drainNextQueuedTurn } from "../../src/services/threadQueueDispatch.ts";
import {
  cancelQueuedTurnRow,
  editQueuedTurnRow,
  enqueueTurn,
  listQueuedTurnsByThread,
} from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import type { ActiveRun } from "../../src/services/turnRunner.ts";
import { until } from "../support/crewHarness.ts";

const CLAUDE = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-5-5",
};

const setup = async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-queue-"));
  const runtime = ManagedRuntime.make(
    makeAppLayer({ dbPath: ":memory:", dataDir: root, seedCwdProject: false }, undefined, {
      enableCheckInScheduler: false,
    }),
  );
  const run = runtime.runPromise;
  const services = await run(
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const { db } = yield* Sqlite.SqliteDatabase;
      db.exec("UPDATE provider_configs SET enabled = 1 WHERE id = 'claude'");
      const project = yield* projects.create({ path: root, name: "queue" });
      const threads = yield* ThreadService.ThreadService;
      const thread = yield* threads.createIdle({
        projectId: project.id,
        title: "Queue",
        runtime: "local",
        branch: "main",
        modelSelection: CLAUDE,
      });
      return {
        db,
        threads,
        thread,
        eventBus: yield* EventBus.EventBus,
        providers: yield* ProviderService.ProviderService,
      };
    }),
  );
  const { db, thread } = services;
  return {
    ...services,
    run,
    setProviderEnabled: (enabled: boolean) =>
      db.query("UPDATE provider_configs SET enabled = ? WHERE id = 'claude'").run(enabled ? 1 : 0),
    queued: () => listQueuedTurnsByThread(db, thread.id).map(({ id, prompt }) => ({ id, prompt })),
    status: () => readThreadById(db, thread.id)?.status,
    turns: async () => (await run(services.threads.getDetail(thread.id))).turns,
    post: (path: string) => {
      const url = `http://127.0.0.1${path}`;
      return run(handleApiRequest(new Request(url, { method: "POST" }), new URL(url)));
    },
    dispose: async () => {
      await runtime.dispose();
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
};

type Setup = Awaited<ReturnType<typeof setup>>;

const activeRun = (): ActiveRun => ({
  turnId: TurnId.make("another-turn"),
  controller: new AbortController(),
  donePromise: Promise.resolve(),
});

const drain = async (
  input: Setup,
  options: {
    readonly duringLookup?: (activeRuns: Map<string, ActiveRun>) => void;
    readonly prepareThread?: (
      thread: Thread,
      activeRuns: Map<string, ActiveRun>,
    ) => Promise<Thread>;
    readonly startTurn?: (prompt: string) => void;
    readonly isClosed?: () => boolean;
  } = {},
) => {
  const { db, eventBus, providers, thread, threads } = input;
  const activeRuns = new Map<string, ActiveRun>();
  const started: string[] = [];
  const { prepareThread } = options;
  await drainNextQueuedTurn({
    db,
    eventBus,
    runnerDeps: {
      db,
      eventBus,
      activeRuns,
      pendingApprovals: new Map(),
      updateThreadStatus: () => null,
      onProjectActivity: () => undefined,
    },
    updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => {
      db.query("UPDATE threads SET status_json = ? WHERE id = ?").run(
        JSON.stringify(status),
        threadId,
      );
      return readThreadById(db, threadId);
    },
    providers: {
      ...providers,
      getConfig: (id) =>
        Effect.sync(() => options.duringLookup?.(activeRuns)).pipe(
          Effect.andThen(providers.getConfig(id)),
        ),
    },
    threadId: thread.id,
    isClosed: options.isClosed ?? (() => false),
    ...(prepareThread
      ? { prepareThread: (next: Thread) => prepareThread(next, activeRuns) }
      : {}),
    startTurn: (_existing, next) => {
      options.startTurn?.(next.prompt);
      started.push(next.prompt);
      const turn = threadTurn(thread.id, next.prompt);
      return turn;
    },
  }).catch(() => undefined);
  expect(threads).toBeDefined();
  return started;
};

const threadTurn = (threadId: ThreadId, userMessage: string) => ({
  id: TurnId.make(crypto.randomUUID()),
  threadId,
  userMessage,
  assistantMessage: "",
  thinkingText: "",
  status: "running" as const,
  startedAt: new Date().toISOString(),
  modelSelection: CLAUDE,
  activities: [],
  approvals: [],
});

describe("a queued message that cannot start", () => {
  let env: Setup;
  let first: string;
  let second: string;
  beforeEach(async () => {
    env = await setup();
    first = enqueueTurn(env.db, { threadId: env.thread.id, prompt: "first" }).id;
    second = enqueueTurn(env.db, { threadId: env.thread.id, prompt: "second" }).id;
  });
  afterEach(() => env.dispose());

  const expectBothQueued = () =>
    expect(env.queued()).toEqual([
      { id: first, prompt: "first" },
      { id: second, prompt: "second" },
    ]);

  it("stays queued in its place when its provider is disabled", async () => {
    env.setProviderEnabled(false);
    expect(await drain(env)).toEqual([]);
    expectBothQueued();
    expect(env.status()).toMatchObject({
      kind: "error",
      message: expect.stringContaining("is disabled. Enable it in Settings"),
    });
  });

  it("stays queued when its provider no longer exists", async () => {
    const gone = enqueueTurn(env.db, {
      threadId: env.thread.id,
      prompt: "gone",
      modelSelection: { ...CLAUDE, providerId: ProviderId.make("missing") },
      front: true,
    });
    expect(await drain(env)).toEqual([]);
    expect(env.queued()[0]).toEqual({ id: gone.id, prompt: "gone" });
    expect(env.status()).toMatchObject({ kind: "error" });
  });

  it("stays queued when another turn starts during the provider lookup", async () => {
    const started = await drain(env, {
      duringLookup: (runs) => runs.set(env.thread.id, activeRun()),
    });
    expect(started).toEqual([]);
    expectBothQueued();
  });

  it("stays queued when the server closes during the provider lookup", async () => {
    let closed = false;
    const started = await drain(env, {
      duringLookup: () => {
        closed = true;
      },
      isClosed: () => closed,
    });
    expect(started).toEqual([]);
    expectBothQueued();
  });

  it("stays queued when another turn starts while the runtime is prepared", async () => {
    const started = await drain(env, {
      prepareThread: async (thread, runs) => {
        runs.set(thread.id, activeRun());
        return thread;
      },
    });
    expect(started).toEqual([]);
    expectBothQueued();
  });

  it("keeps its id and place when the runtime cannot be prepared", async () => {
    const started = await drain(env, { prepareThread: () => Promise.reject(new Error("no disk")) });
    expect(started).toEqual([]);
    expectBothQueued();
    expect(env.status()).toEqual({ kind: "error", message: "Could not switch runtime: no disk" });
  });

  it("returns to its place when the turn fails to start", async () => {
    const started = await drain(env, {
      startTurn: () => {
        throw new Error("database is locked");
      },
    });
    expect(started).toEqual([]);
    expectBothQueued();
    expect(env.status()).toEqual({
      kind: "error",
      message: "Could not start the queued message: database is locked",
    });
  });

  it("starts with the text it has once the runtime is prepared", async () => {
    const started = await drain(env, {
      prepareThread: async (thread) => {
        editQueuedTurnRow(env.db, thread.id, first, { prompt: "first, edited" });
        return thread;
      },
    });
    expect(started).toEqual(["first, edited"]);
    expect(env.queued()).toEqual([{ id: second, prompt: "second" }]);
  });

  it("gives its place to the next message when it is canceled during preparation", async () => {
    let cancelOnce = true;
    const started = await drain(env, {
      prepareThread: async (thread) => {
        if (cancelOnce) cancelQueuedTurnRow(env.db, thread.id, first);
        cancelOnce = false;
        return thread;
      },
    });
    expect(started).toEqual(["second"]);
    expect(env.queued()).toEqual([]);
  });
});

describe("sending a preserved queued message", () => {
  let env: Setup;
  let prompts: string[];
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeEach(async () => {
    env = await setup();
    prompts = [];
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
      prompts.push("run");
      return { finalText: "Ok." };
    });
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const promote = (id: string) => env.post(`/api/threads/${env.thread.id}/queue/${id}/promote`);
  const messages = async () =>
    (await env.turns())
      .filter((turn) => turn.status === "completed")
      .map((turn) => turn.userMessage);

  it("starts it on an idle thread, then drains the rest in order", async () => {
    enqueueTurn(env.db, { threadId: env.thread.id, prompt: "first" });
    const second = enqueueTurn(env.db, { threadId: env.thread.id, prompt: "second" });
    expect((await promote(second.id))?.status).toBe(200);
    await until(async () => (await messages()).length === 2);
    expect(await messages()).toEqual(["second", "first"]);
    expect(env.queued()).toEqual([]);
  });

  it("reports why it still cannot start and keeps it queued", async () => {
    const item = enqueueTurn(env.db, { threadId: env.thread.id, prompt: "first" });
    env.setProviderEnabled(false);
    const response = await promote(item.id);
    expect(response?.ok).toBe(false);
    expect(await response?.json()).toMatchObject({ error: expect.stringContaining("is disabled") });
    expect(env.queued()).toEqual([{ id: item.id, prompt: "first" }]);

    env.setProviderEnabled(true);
    expect((await promote(item.id))?.status).toBe(200);
    await until(async () => (await messages()).length === 1);
    expect(env.queued()).toEqual([]);
  });

  it("survives its provider being disabled while the running turn finishes", async () => {
    const gate = Promise.withResolvers<{ finalText: string }>();
    spy.mockImplementationOnce(() => gate.promise);
    await env.run(env.threads.sendTurn(env.thread.id, { prompt: "running" }));
    await env.run(env.threads.dispatchTurn(env.thread.id, { prompt: "next", mode: "queue" }));
    env.setProviderEnabled(false);
    gate.resolve({ finalText: "Done." });
    await until(() => env.status()?.kind === "error");
    expect(env.queued().map((item) => item.prompt)).toEqual(["next"]);
  });
});
