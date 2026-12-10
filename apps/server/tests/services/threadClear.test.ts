import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ClearThreadResult } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeThreadContextOps } from "../../src/services/threadCompaction.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById, readThreadContextHash } from "../../src/services/threadStore.ts";
import {
  apiRequest,
  awaitTurn,
  createProjectAgent,
  runApp,
  startThread,
} from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const mockSession = (recorded: string[] = [], sessions: (string | undefined)[] = []) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      recorded.push(input.prompt);
      sessions.push(input.providerSessionId);
      input.emit({ kind: "session", providerSessionId: "clear-sess" });
      return {
        finalText: "Done.",
        providerSessionId: "clear-sess",
        usage: { inputTokens: 100, outputTokens: 20, contextWindowTokens: 200_000 },
      };
    },
  );

const postClear = (threadId: string) =>
  Effect.gen(function* () {
    const res = yield* apiRequest("POST", `/api/threads/${threadId}/clear`);
    return { status: res?.status, res };
  });

describe("thread /clear", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("bumps the epoch, drops session state, keeps turns, and publishes thread.upserted", async () => {
    const { repo } = temp.gitRepo("scuttle-clear-test-");
    mockSession();

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const { db } = yield* Sqlite.SqliteDatabase;
        const started = yield* startThread(repo, "clear-repo", "First prompt");
        yield* awaitTurn(events, { userMessage: "First prompt" });
        db.query(
          "UPDATE threads SET last_context_hash = 'abc', active_summary = 'old' WHERE id = ?",
        ).run(started.thread.id);
        const before = readThreadById(db, started.thread.id)!;
        expect(before.providerSessionId).toBe("clear-sess");
        events.length = 0;

        const { status, res } = yield* postClear(started.thread.id);
        expect(status).toBe(200);
        const payload = Schema.decodeUnknownSync(ClearThreadResult)(
          yield* Effect.promise(() => res!.json()),
        );

        expect(payload.sessionEpoch).toBe((before.sessionEpoch ?? 0) + 1);
        expect(payload.thread.providerSessionId).toBeUndefined();
        expect(payload.thread.activeSummary).toBeUndefined();
        expect(payload.thread.lastUsage).toBeUndefined();
        expect(readThreadContextHash(db, started.thread.id)).toBeNull();
        expect((yield* threads.getDetail(started.thread.id)).turns).toHaveLength(1);
        const upserts = events.filter(
          (e) => e.kind === "thread.upserted" && e.thread.id === started.thread.id,
        );
        expect(upserts).toHaveLength(1);
      }),
    );
  });

  it("is idempotent: a second clear leaves the epoch alone and emits no event", async () => {
    const { repo } = temp.gitRepo("scuttle-clear-test-");
    mockSession();

    await runApp((events) =>
      Effect.gen(function* () {
        const started = yield* startThread(repo, "idem-repo", "Hello");
        yield* awaitTurn(events, { userMessage: "Hello" });

        const first = yield* postClear(started.thread.id);
        const firstBody = Schema.decodeUnknownSync(ClearThreadResult)(
          yield* Effect.promise(() => first.res!.json()),
        );
        events.length = 0;

        const second = yield* postClear(started.thread.id);
        expect(second.status).toBe(200);
        const secondBody = Schema.decodeUnknownSync(ClearThreadResult)(
          yield* Effect.promise(() => second.res!.json()),
        );

        expect(secondBody.sessionEpoch).toBe(firstBody.sessionEpoch);
        expect(secondBody.thread.updatedAt).toBe(firstBody.thread.updatedAt);
        expect(events.filter((e) => e.kind === "thread.upserted")).toHaveLength(0);
      }),
    );
  });

  it("clears a bot session but keeps its profile and memories, and re-delivers stable context", async () => {
    const { repo } = temp.gitRepo("scuttle-clear-test-");
    const prompts: string[] = [];
    const sessions: (string | undefined)[] = [];
    mockSession(prompts, sessions);

    await runApp((events) =>
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const { agent } = yield* createProjectAgent(repo, "bot-clear");
        yield* agents.createMemory(agent.id, {
          category: "convention",
          title: "Keep me",
          content: "Pinned memory survives clear.",
          pinned: true,
        });
        const t0 = yield* agents.sendTurn(agent.id, { prompt: "Bot first" });
        yield* awaitTurn(events, { id: t0.id });

        const { status } = yield* postClear(agent.primaryThreadId);
        expect(status).toBe(200);
        expect(yield* agents.listMemories(agent.id)).toHaveLength(1);
        expect((yield* threads.getDetail(agent.primaryThreadId)).turns).toHaveLength(1);

        const t1 = yield* threads.sendTurn(agent.primaryThreadId, { prompt: "Bot second" });
        yield* awaitTurn(events, { id: t1.id });
        const last = prompts[prompts.length - 1]!;
        expect(last).not.toContain("<scuttle_session_handoff>");
        expect(last).toContain("<scuttle_agent_context>");
        expect(last).toContain("Pinned memory survives clear.");
        expect(last).toContain("Bot second");
        expect(sessions[sessions.length - 1]).toBeUndefined();
      }),
    );
  });

  it("rejects clearing while a turn is running and for unknown threads", async () => {
    const { repo } = temp.gitRepo("scuttle-clear-test-");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        started = true;
        await gate;
        return { finalText: "late", providerSessionId: input.providerSessionId ?? "s" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const running = yield* startThread(repo, "busy-repo", "Long task");
        yield* Effect.promise(() => waitUntil(() => started));

        const busy = yield* Effect.exit(threads.clear(running.thread.id));
        expect(Exit.isFailure(busy)).toBe(true);
        expect(JSON.stringify(busy)).toContain("Stop the running turn before clearing");
        expect((yield* postClear(running.thread.id)).status).toBeGreaterThanOrEqual(400);

        const missing = yield* Effect.exit(threads.clear(ThreadId.make("thr_missing")));
        expect(Exit.isFailure(missing)).toBe(true);
        expect((yield* postClear("thr_missing")).status).toBeGreaterThanOrEqual(400);

        release();
        yield* awaitTurn(events, { userMessage: "Long task" });
      }),
    );
  });

  it("rejects clearing while compaction is in progress", async () => {
    const pending = new Promise<void>(() => undefined);
    const ops = makeThreadContextOps({
      db: undefined as never,
      eventBus: undefined as never,
      activeRuns: new Map(),
      rollovers: { inProgress: () => pending, compact: () => Promise.reject(new Error("unused")) },
      requireThread: () => Effect.die("requireThread must not run"),
      drainQueue: () => Promise.resolve(),
    });

    const exit = await Effect.runPromise(Effect.exit(ops.clear(ThreadId.make("thr_compacting"))));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain(
      "Wait for compaction to finish before clearing this thread's context.",
    );
  });
});
