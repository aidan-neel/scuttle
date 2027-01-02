import { waitForThreadTurn } from "../../src/mcp/threadOrchestrationHandlers.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { makeBotMessaging } from "../../src/services/botMessaging.ts";
import { continuationState, prepareContinuation } from "../../src/services/agentMessageSteer.ts";
import { readRouting } from "../../src/services/turnRouting.ts";
import { enqueueTurn } from "../../src/services/threadQueueStore.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { insertHistoryProject, insertHistoryThread } from "../support/threadHistoryFixtures.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import { makeRestartHost } from "../support/restartHost.ts";

const sender = { id: "a", name: "Lee", linked: false, threadId: ThreadId.make("a") };
const second = { ...sender, id: "b", threadId: ThreadId.make("b") };
const abort = (signal: AbortSignal) =>
  new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

describe("persistent agent messages", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());
  it("steers once, keeps replies private and ordered, and resumes the original request", async () => {
    const started = Promise.withResolvers<void>();
    const answering = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let calls = 0;
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.emit({ kind: "session", providerSessionId: "session" });
      if (input.prompt.includes("Resume the interrupted work below"))
        return { finalText: "resumed" };
      if (input.prompt.includes("Answer only the sending agent")) {
        calls++;
        answering.resolve();
        await finish.promise;
        input.emit({ kind: "assistant.delta", text: "private " + calls });
        return { finalText: "private " + calls };
      }
      started.resolve();
      await abort(input.signal);
      return { interrupted: true };
    });
    await runApp((events, runtime) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(temp.make("agent-msg-"), "target");
        const threads = yield* ThreadService;
        const bots = yield* makeBotMessaging;
        const { db } = yield* SqliteDatabase;
        const thread = agent.primaryThreadId;
        const original = yield* threads.sendTurn(thread, { prompt: "original" });
        yield* Effect.promise(() => started.promise);
        const input = { bot: agent.id, message: "same message" };
        const waiter = waitForThreadTurn(
          {
            db,
            threads,
            projects: yield* ProjectService,
            subscribe: (yield* EventBus).subscribe,
            currentBranch: async () => null,
            promoteThread: async () => {
              throw Error("unexpected promotion");
            },
          },
          { threadId: thread, turnId: original.id, timeoutMs: 5000 },
        );
        const first = runtime.runPromise(bots.messageBot({ ...input, sender, waitMs: 5000 }));
        yield* Effect.promise(() => answering.promise);
        expect(continuationState(db, thread, original.id).pending).toBe(true);
        const receipt = yield* bots.messageBot({ ...input, sender: second });
        expect(receipt.delivery).toBe("queued");
        const third = runtime.runPromise(bots.messageBot({ ...input, sender, waitMs: 5000 }));
        yield* Effect.promise(() =>
          waitUntil(
            () =>
              db
                .query<{ n: number }, []>(
                  "SELECT COUNT(*) AS n FROM queued_turns WHERE status='queued'",
                )
                .get()?.n === 3,
          ),
        );
        finish.resolve();
        expect(yield* Effect.promise(() => first)).toMatchObject({
          delivery: "steered",
          reply: "private 1",
        });
        expect(yield* Effect.promise(() => third)).toMatchObject({
          delivery: "queued",
          reply: "private 3",
        });
        yield* Effect.promise(() =>
          waitUntil(() =>
            events.some(
              (e) =>
                e.kind === "turn.upserted" && e.turn.continuation && e.turn.status === "completed",
            ),
          ),
        );
        const detail = yield* threads.getDetail(thread);
        expect(detail.turns.map((t) => t.sender?.id)).toEqual([
          undefined,
          "a",
          "b",
          "a",
          undefined,
        ]);
        expect(detail.turns.at(-1)?.origin).toBeUndefined();
        expect(yield* Effect.promise(() => waiter)).toMatchObject({
          timedOut: false,
          turnId: detail.turns.at(-1)?.id,
          turnStatus: "completed",
        });
        expect(continuationState(db, thread, original.id)).toEqual({
          pending: false,
          turnId: detail.turns.at(-1)?.id,
        });
        expect(events.some((e) => e.kind === "turn.delta" && e.delta.includes("private"))).toBe(
          false,
        );
        expect(detail.turns.some((turn) => turn.assistantMessage.includes("private"))).toBe(false);
        expect(
          (yield* bots.readBot(agent.id, 1, second.threadId, receipt.messageId)).messages,
        ).toMatchObject([{ reply: "private 2" }]);
        expect(
          (yield* bots.readBot(agent.id, 1, sender.threadId, receipt.messageId)).messages,
        ).toEqual([]);
      }),
    );
  }, 15000);

  for (const scenario of [
    "no session",
    "approval",
    "question",
    "failed steer",
    "bounce",
    "stop",
    "settling",
  ] as const) {
    it("protects running work during " + scenario, async () => {
      const ready = Promise.withResolvers<void>();
      const decisions: unknown[] = [];
      spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
        if (scenario !== "no session") input.emit({ kind: "session", providerSessionId: "sid" });
        if (scenario === "approval" || scenario === "question")
          input.emit({
            kind: "approval.requested",
            requestId: "pending",
            approvalKind: scenario === "question" ? "question" : "permission",
            title: "Run?",
            options: [{ id: "yes", label: "Yes" }],
            resolve: (d) => decisions.push(d),
          });
        ready.resolve();
        await abort(input.signal);
        return { interrupted: true };
      });
      await runApp(() =>
        Effect.gen(function* () {
          const { agent } = yield* createProjectAgent(temp.make("agent-msg-"), "target");
          const threads = yield* ThreadService;
          const { db } = yield* SqliteDatabase;
          const id = agent.primaryThreadId;
          const turn = yield* threads.sendTurn(
            id,
            { prompt: "original" },
            { origin: scenario === "bounce" ? "bounce" : "system" },
          );
          yield* Effect.promise(() => ready.promise);
          if (scenario === "settling") {
            expect(
              prepareContinuation(db, yield* threads.get(id), {
                turnId: turn.id,
                origin: "system",
                settling: true,
                controller: new AbortController(),
                donePromise: Promise.resolve(),
              }),
            ).toBeUndefined();
            return;
          }
          if (scenario === "failed steer")
            db.run(
              "CREATE TRIGGER fail_steer BEFORE INSERT ON turns WHEN NEW.origin='agent' BEGIN SELECT RAISE(FAIL,'cannot start'); END",
            );
          const sent = yield* (yield* makeBotMessaging).messageBot({
            bot: agent.id,
            message: "message",
            sender,
          });
          expect(decisions).toEqual([]);
          if (scenario === "stop") {
            expect(sent.delivery).toBe("steered");
            expect(continuationState(db, id, turn.id).pending).toBe(true);
            yield* threads.interrupt(id);
            expect(continuationState(db, id, turn.id).pending).toBe(false);
          } else {
            expect(sent.delivery).toBe("queued");
            expect((yield* threads.listQueuedTurns(id)).length).toBe(1);
          }
        }),
      );
    });
  }

  it("upgrades queued rows once and ignores unreadable routing", () => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    insertHistoryProject(db, "project", "project");
    insertHistoryThread(db, {
      id: "thread",
      projectId: "project",
      title: "Title",
      updatedAt: new Date().toISOString(),
    });
    const row = enqueueTurn(db, { threadId: ThreadId.make("thread"), prompt: "old" });
    db.run(
      "ALTER TABLE turns DROP COLUMN routing_json; ALTER TABLE queued_turns DROP COLUMN routing_json; PRAGMA user_version=30;",
    );
    expect(applyScuttleMigrations(db)).toBe(true);
    expect(applyScuttleMigrations(db)).toBe(false);
    expect(readRouting(db, "queued_turns", row.id)).toBeUndefined();
    db.run("UPDATE queued_turns SET routing_json='broken'");
    const warning = spyOn(console, "warn").mockImplementation(() => {});
    expect(readRouting(db, "queued_turns", row.id)).toBeUndefined();
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("claims a continuation once after a restart between turns", async () => {
    const host = makeRestartHost();
    try {
      await host.start();
      const agent = await host.captain();
      const id = TurnId.make("original");
      using db = new Database(host.root + "/state.sqlite");
      enqueueTurn(db, {
        id: "resume:" + id,
        threadId: agent.primaryThreadId,
        prompt: "finish original",
        origin: "system",
        routing: { kind: "continuation", origin: "system", originalTurnId: id, previousTurnId: id },
      });
      await host.restart();
      await waitUntil(() => host.prompts.some((p) => p.includes("finish original")));
      await waitUntil(() => !!db.query("SELECT 1 FROM turns WHERE status='completed'").get());
      await host.restart();
      expect(host.prompts.filter((p) => p.includes("finish original"))).toHaveLength(1);
      expect(db.query("SELECT origin,routing_json FROM turns").get()).toMatchObject({
        origin: "system",
        routing_json: expect.stringContaining("continuation"),
      });
    } finally {
      await host.dispose();
    }
  }, 20000);
});
