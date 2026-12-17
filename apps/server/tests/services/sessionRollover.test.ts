import { describe, expect, it, spyOn } from "bun:test";
import type { ServerPushEvent, TurnUsage } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { ModelTierService } from "../../src/services/ModelTierService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeWaitUntil } from "../support/wait.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const waitUntil = makeWaitUntil(3_000);

const SEMANTIC_NOTE = [
  "## Goal / Focus",
  "Ship the WAL migration.",
  "## Key Decisions & Rationale",
  "- SEMANTIC_DECISION: use WAL because readers must not block the writer.",
  "## Files / State",
  "- apps/server/src/persistence/Sqlite.ts",
  "## Open Work & Blockers",
  "- Benchmark checkpoints.",
  "## Recent Tail",
  "- Discussed checkpoint cadence.",
].join("\n");

interface Calls {
  readonly flush: Array<string | undefined>;
  readonly summarizer: HarnessTurnInput[];
  readonly turns: HarnessTurnInput[];
}

const isSummarizer = (input: HarnessTurnInput) =>
  input.prompt.includes("You write the handoff note");

describe("Bot session rollover", () => {
  const temp = useTempDirs();

  it("flushes memories, writes a fast-tier handoff, and resets the session once a turn fills the budget", async () => {
    const { repo } = temp.gitRepo("scuttle-rollover-test-");
    const calls: Calls = { flush: [], summarizer: [], turns: [] };
    const usageByPrompt = new Map<string, TurnUsage>([
      [
        "Plan the WAL migration",
        { inputTokens: 40_000, outputTokens: 500, contextWindowTokens: 200_000 },
      ],
      [
        "Write the migration",
        {
          inputTokens: 150_000,
          cacheReadTokens: 15_000,
          outputTokens: 900,
          contextWindowTokens: 200_000,
        },
      ],
      ["Benchmark it", { inputTokens: 170_000, outputTokens: 400, contextWindowTokens: 200_000 }],
    ]);
    const flushGate = Promise.withResolvers<void>();
    let sessions = 0;
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("<scuttle_memory_flush>")) {
          calls.flush.push(input.providerSessionId);
          await flushGate.promise;
          return { finalText: "NO_REPLY", providerSessionId: input.providerSessionId ?? "" };
        }
        if (isSummarizer(input)) {
          calls.summarizer.push(input);
          return { finalText: SEMANTIC_NOTE };
        }
        calls.turns.push(input);
        const sessionId = input.providerSessionId ?? `sess-${++sessions}`;
        input.emit({ kind: "session", providerSessionId: sessionId });
        const prompt = [...usageByPrompt.keys()].find((key) => input.prompt.includes(key));
        const usage = prompt ? usageByPrompt.get(prompt) : undefined;
        if (usage) input.emit({ kind: "usage", usage });
        return { finalText: "Done.", providerSessionId: sessionId, ...(usage ? { usage } : {}) };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const events: ServerPushEvent[] = [];
          (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          yield* (yield* ModelTierService).setEnabled(true);
          yield* (yield* ModelTierService).setScope(
            { kind: "global" },
            {
              nano: {
                providerId: ProviderId.make("claude"),
                providerKind: "claude",
                model: "claude-haiku-4-5",
              },
            },
          );
          const project = yield* projects.create({ path: repo, name: "repo" });
          const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
          const threadId = agent.primaryThreadId;
          const completed = (prompt: string) =>
            events.some(
              (e) =>
                e.kind === "turn.upserted" &&
                e.turn.userMessage === prompt &&
                e.turn.status === "completed",
            );
          const send = (prompt: string) =>
            Effect.gen(function* () {
              yield* agents.sendTurn(agent.id, { prompt });
              yield* Effect.promise(() => waitUntil(() => completed(prompt)));
            });

          yield* send("Plan the WAL migration");
          expect(readThreadById(db, threadId)?.sessionEpoch ?? 0).toBe(0);
          yield* send("Write the migration");
          yield* Effect.promise(() => waitUntil(() => calls.flush.length === 1));
          expect(calls.flush[0]).toBe("sess-1");

          const queued = yield* threads.dispatchTurn(threadId, { prompt: "Benchmark it" });
          expect(queued.kind).toBe("queued");
          flushGate.resolve();

          yield* Effect.promise(() => waitUntil(() => completed("Benchmark it")));
          yield* Effect.promise(() =>
            waitUntil(() => readThreadById(db, threadId)?.sessionEpoch === 2),
          );
          const thread = readThreadById(db, threadId)!;
          expect(thread.activeSummary).toContain("SEMANTIC_DECISION");
          expect(thread.activeSummary).toContain("# Session handoff (epoch 1 -> 2)");
          expect(calls.summarizer).toHaveLength(2);
          expect(calls.flush).toEqual(["sess-1", "sess-2"]);
          expect(calls.summarizer[0]!.model).toBe("claude-haiku-4-5");
          expect(calls.summarizer[0]!.interactionMode).toBe("default");
          expect(calls.summarizer[0]!.runtimeMode).toBe("approval-required");
          expect(calls.summarizer[0]!.providerSessionId).toBeUndefined();
          expect(calls.summarizer[0]!.prompt).toContain("Write the migration");

          const resumed = calls.turns[calls.turns.length - 1]!;
          expect(resumed.providerSessionId).toBeUndefined();
          expect(resumed.prompt).toContain("SEMANTIC_DECISION");
          expect(resumed.prompt).toContain("# Session handoff (epoch 0 -> 1)");

          const visible = (yield* threads.getDetail(threadId)).turns.map((t) => t.userMessage);
          expect(visible).toEqual([
            "Plan the WAL migration",
            "Write the migration",
            "Benchmark it",
          ]);
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("stops the reset when the person interrupts the thread, then runs their queued message", async () => {
    const { repo } = temp.gitRepo("scuttle-rollover-test-");
    const flushStarted = Promise.withResolvers<void>();
    const resumedSessions: Array<string | undefined> = [];
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("<scuttle_memory_flush>")) {
          flushStarted.resolve();
          await new Promise((resolve) => input.signal.addEventListener("abort", resolve));
          return { interrupted: true };
        }
        resumedSessions.push(input.providerSessionId);
        input.emit({ kind: "session", providerSessionId: "sess-1" });
        const inputTokens = input.prompt.includes("one") ? 20_000 : 170_000;
        const usage = { inputTokens, outputTokens: 10, contextWindowTokens: 200_000 };
        input.emit({ kind: "usage", usage });
        return { finalText: "Done.", providerSessionId: "sess-1", usage };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const events: ServerPushEvent[] = [];
          (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: repo, name: "repo" });
          const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
          const threadId = agent.primaryThreadId;
          const completed = (prompt: string) =>
            events.some(
              (e) =>
                e.kind === "turn.upserted" &&
                e.turn.userMessage === prompt &&
                e.turn.status === "completed",
            );
          yield* agents.sendTurn(agent.id, { prompt: "one" });
          yield* Effect.promise(() => waitUntil(() => completed("one")));
          yield* agents.sendTurn(agent.id, { prompt: "two" });
          yield* Effect.promise(() => flushStarted.promise);

          expect((yield* threads.dispatchTurn(threadId, { prompt: "four" })).kind).toBe("queued");
          yield* threads.interrupt(threadId);
          yield* Effect.promise(() => waitUntil(() => completed("four")));
          expect(readThreadById(db, threadId)?.sessionEpoch ?? 0).toBe(0);
          expect(resumedSessions.at(-1)).toBe("sess-1");
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("falls back to the built-in handoff when the summarizer reply is unusable", async () => {
    const { repo } = temp.gitRepo("scuttle-rollover-test-");
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (isSummarizer(input)) return { finalText: "Sure! Here is a summary without sections." };
        if (input.prompt.includes("<scuttle_memory_flush>")) throw new Error("provider offline");
        input.emit({ kind: "session", providerSessionId: "sess-a" });
        return {
          finalText: "We chose SQLite because it ships in Bun.",
          providerSessionId: "sess-a",
        };
      },
    );
    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
    );
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const events: ServerPushEvent[] = [];
          (yield* EventBus.EventBus).subscribe((e) => events.push(e));
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          yield* (yield* ModelTierService).setEnabled(true);
          yield* (yield* ModelTierService).setScope(
            { kind: "global" },
            {
              nano: {
                providerId: ProviderId.make("claude"),
                providerKind: "claude",
                model: "claude-haiku-4-5",
              },
            },
          );
          const project = yield* projects.create({ path: repo, name: "repo" });
          const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
          yield* agents.sendTurn(agent.id, { prompt: "Pick a database for apps/server/src/db.ts" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some((e) => e.kind === "turn.upserted" && e.turn.status === "completed"),
            ),
          );
          const result = yield* threads.compact(agent.primaryThreadId, { focus: "Storage" });
          expect(result.sessionEpoch).toBe(1);
          expect(result.summary).toContain("## Recent Tail");
          expect(result.summary).toContain("Focus: Storage");
          expect(result.summary).toContain("We chose SQLite because it ships in Bun.");
          expect(result.summary).toContain("- apps/server/src/db.ts");
          const compactionEvents = events.filter(
            (e) => e.kind === "thread.compaction" && e.threadId === agent.primaryThreadId,
          );
          expect(
            compactionEvents.map((e) =>
              e.kind === "thread.compaction"
                ? e.state.kind === "running"
                  ? e.state.stage
                  : "finished"
                : null,
            ),
          ).toEqual(["flushing-memories", "summarizing", "rolling-over", "finished"]);
          expect(
            events.some(
              (e) =>
                e.kind === "thread.live" &&
                e.live.threadId === agent.primaryThreadId &&
                e.live.activity.kind === "compacting",
            ),
          ).toBe(true);
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });
});
