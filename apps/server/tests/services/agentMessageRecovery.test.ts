import { Database } from "bun:sqlite";
import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { threadRecord, turnRecords } from "../../src/cloud/cloudFleetRecords.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { makeBotMessaging } from "../../src/services/botMessaging.ts";
import { WorkSplitService } from "../../src/services/captain/WorkSplitService.ts";
import { continuationState } from "../../src/services/agentMessageSteer.ts";
import { enqueueTurn } from "../../src/services/threadQueueStore.ts";
import { routingJson } from "../../src/services/turnRouting.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { insertHistoryTurn } from "../support/threadHistoryFixtures.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import { makeRestartHost } from "../support/restartHost.ts";
import {
  holdTurns,
  runLinked,
  pickEnvironment,
  awaitThread,
  startRunningThread,
  readDetail,
} from "../support/pendingMoveHarness.ts";

const temp = useTempDirs();
afterEach(() => mock.restore());
const sender = { id: "a", name: "Lee", linked: false, threadId: ThreadId.make("sender") };
const route = { kind: "agentMessage", messageId: "message", replyTo: "target", sender } as const;
const seed = (db: Database, threadId: ThreadId, id: string, seq: number, finalReport?: string) => {
  insertHistoryTurn(db, {
    id,
    threadId,
    seq,
    userMessage: "request",
    assistantMessage: "",
    startedAt: new Date().toISOString(),
    finalReport,
  });
};
const resume = (
  db: Database,
  threadId: ThreadId,
  originalTurnId: TurnId,
  previousTurnId = originalTurnId,
) =>
  enqueueTurn(db, {
    id: "resume:" + previousTurnId,
    threadId,
    origin: "user",
    prompt: "original",
    routing: { kind: "continuation", origin: "user", originalTurnId, previousTurnId },
  });

for (const saved of [false, true])
  it(
    "recovers private messages once on restart, saved=" + saved,
    async () => {
      const host = makeRestartHost();
      try {
        await host.start();
        const { primaryThreadId: id } = await host.captain();
        using db = new Database(host.root + "/state.sqlite");
        seed(db, id, "answer", 1, saved ? "saved" : undefined);
        db.query(
          "UPDATE turns SET origin='agent',status='running',completed_at=NULL,routing_json=? WHERE id='answer'",
        ).run(routingJson(route));
        resume(db, id, TurnId.make("original"));
        await host.restart();
        await waitUntil(
          () => !!db.query("SELECT 1 FROM turns WHERE origin='user' AND status='completed'").get(),
        );
        await host.restart();
        expect(
          host.prompts.map((p) =>
            p.includes("Answer only the sending agent")
              ? "answer"
              : p.includes("Resume the interrupted work")
                ? "resume"
                : "other",
          ),
        ).toEqual(saved ? ["resume"] : ["answer", "resume"]);
        expect(
          db
            .query(
              "SELECT routing_json,final_report FROM turns WHERE origin='agent' AND status='completed'",
            )
            .all(),
        ).toEqual([{ routing_json: routingJson(route), final_report: saved ? "saved" : "Ok." }]);
      } finally {
        await host.dispose();
      }
    },
    20000,
  );

it("redacts private reports from forks and cloud records", () =>
  runApp(() =>
    Effect.gen(function* () {
      const cwd = temp.make("fork-");
      const { agent } = yield* createProjectAgent(cwd, "target");
      const id = agent.primaryThreadId;
      const { db } = yield* SqliteDatabase;
      seed(db, id, "private", 1, "secret");
      seed(db, id, "normal", 2, "visible");
      db.query("UPDATE turns SET origin='agent',routing_json=? WHERE id='private'").run(
        routingJson(route),
      );
      const fork = yield* (yield* WorkSplitService).createForkRecord(
        id,
        { kind: "fork" },
        { cwd, branch: "fork", worktreePath: cwd },
      );
      const cloud = threadRecord(db, yield* (yield* ThreadService).get(id), {
        agentId: null,
        cloudProjectId: null,
        environment: { id: null, name: null },
        bindingVersion: 1,
      });
      expect([
        db
          .query<{ final_report: string | null }, [string]>(
            "SELECT final_report FROM turns WHERE thread_id=? ORDER BY seq",
          )
          .all(fork.id)
          .map((r) => r.final_report),
        cloud && turnRecords(db, cloud).map((t) => t.finalReport),
      ]).toEqual([
        [null, "visible"],
        [null, "visible"],
      ]);
    }),
  ));

it("tracks every link through three interruptions", () =>
  runApp(() =>
    Effect.gen(function* () {
      const { agent } = yield* createProjectAgent(temp.make("chain-"), "target");
      const thread = agent.primaryThreadId;
      const { db } = yield* SqliteDatabase;
      const originalTurnId = TurnId.make("root");
      const ids = [originalTurnId, TurnId.make("one"), TurnId.make("two"), TurnId.make("three")];
      for (const [i, id] of ids.slice(0, 3).entries()) {
        seed(db, thread, id, i + 1);
        if (i)
          db.query("UPDATE turns SET routing_json=? WHERE id=?").run(
            routingJson({
              kind: "continuation",
              origin: "user",
              originalTurnId,
              previousTurnId: ids[i - 1]!,
            }),
            id,
          );
      }
      const queued = resume(db, thread, originalTurnId, ids[2]);
      for (const id of ids.slice(0, 3))
        expect(continuationState(db, thread, id).pending).toBe(true);
      db.query("UPDATE queued_turns SET status='promoted' WHERE id=?").run(queued.id);
      seed(db, thread, "three", 4);
      db.query(
        "UPDATE turns SET routing_json=(SELECT routing_json FROM queued_turns WHERE id=?) WHERE id='three'",
      ).run(queued.id);
      for (const id of ids)
        expect(continuationState(db, thread, id)).toEqual({ pending: false, turnId: "three" });
    }),
  ));

it("finishes earlier messages and continuation before moving, leaving later messages queued", async () => {
  const turns = holdTurns();
  await runLinked(temp.make("linked-"), (events) =>
    Effect.gen(function* () {
      const { id } = yield* startRunningThread(temp.make("move-"));
      yield* Effect.promise(() => waitUntil(() => turns.runTurn.mock.calls.length > 0));
      const threads = yield* ThreadService;
      const send = (messageId: string) =>
        threads.dispatchTurn(
          id,
          { prompt: messageId, mode: "steer" },
          { origin: "agent", routing: { ...route, messageId } },
        );
      expect((yield* send("first")).kind).toBe("steered");
      expect((yield* send("second")).kind).toBe("queued");
      expect((yield* pickEnvironment(id, "env-ws")).result.kind).toBe("queued");
      expect((yield* send("late")).kind).toBe("queued");
      turns.release();
      yield* awaitThread(events, (t) => t.environment?.id === "env-ws");
      const detail = yield* readDetail(id);
      expect(detail.turns.slice(1).map((t) => (t.continuation ? "resume" : t.userMessage))).toEqual(
        ["first", "second", "resume"],
      );
    }),
  );
});

for (const action of ["steer", "promote", "stop", "edit", "compaction"] as const)
  it("protects private answers during " + action, async () => {
    const ready = Promise.withResolvers<void>();
    const answering = Promise.withResolvers<void>();
    const calls: string[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.emit({ kind: "session", providerSessionId: "session" });
      const hold = () =>
        new Promise<void>((resolve) =>
          input.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      if (input.prompt.includes("Resume the interrupted work below")) {
        calls.push("resume");
        return { finalText: "done" };
      }
      if (input.prompt.includes("Answer only the sending agent")) {
        if (!calls.length) {
          calls.push("partial");
          input.emit({ kind: "assistant.delta", text: "partial" });
          answering.resolve();
          await hold();
          return { interrupted: true };
        }
        calls.push("answer");
        return { finalText: "real answer" };
      }
      if (input.prompt.includes("user priority")) {
        calls.push("user");
        return { finalText: "user reply" };
      }
      if (action === "compaction")
        input.emit({
          kind: "activity.started",
          key: "compact",
          activityKind: "compaction",
          label: "Compacting",
          activeLabel: "Compacting",
        });
      ready.resolve();
      await hold();
      return { interrupted: true };
    });
    await runApp((_, runtime) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(temp.make("agent-"), "target");
        const id = agent.primaryThreadId;
        const threads = yield* ThreadService;
        const bots = yield* makeBotMessaging;
        yield* threads.sendTurn(id, { prompt: "original" });
        yield* Effect.promise(() => ready.promise);
        const input = { bot: agent.id, message: "request", sender, replyTo: "target" };
        if (action === "compaction") {
          expect(
            (yield* threads.dispatchTurn(
              id,
              { prompt: "request", mode: "steer" },
              { origin: "agent", routing: route },
            )).kind,
          ).toBe("queued");
          return;
        }
        const first = runtime.runPromise(bots.messageBot({ ...input, waitMs: 2500 }));
        void first.catch(() => {});
        yield* Effect.promise(() => answering.promise);
        if (action === "edit") {
          const second = runtime.runPromise(bots.messageBot({ ...input, waitMs: 1500 }));
          void second.catch(() => {});
          const { db } = yield* SqliteDatabase;
          yield* Effect.promise(() =>
            waitUntil(
              () => db.query("SELECT id FROM queued_turns WHERE origin='agent'").get() !== null,
            ),
          );
          const queue = yield* threads.listQueuedTurns(id);
          expect(queue).toHaveLength(2);
          for (const item of queue) {
            expect(
              (yield* threads
                .editQueuedTurn(id, item.id, { prompt: "private work" })
                .pipe(Effect.result))._tag,
            ).toBe("Failure");
            yield* threads.cancelQueuedTurn(id, item.id);
          }
          expect(yield* Effect.promise(() => second)).toMatchObject({ status: "cancelled" });
        }
        if (action === "stop" || action === "edit") {
          yield* threads.interrupt(id);
          const stopped = yield* Effect.promise(() => first);
          expect(stopped).toMatchObject({
            status: "interrupted",
            reply: "",
          });
          expect(
            (yield* bots.readBot(agent.id, 1, "target", stopped.messageId)).messages,
          ).toMatchObject([{ status: "interrupted", reply: "" }]);
          expect(yield* threads.listQueuedTurns(id)).toHaveLength(0);
          return;
        }
        const result = yield* threads.dispatchTurn(id, {
          prompt: "user priority",
          mode: action === "steer" ? "steer" : "queue",
        });
        if (result.kind === "queued") {
          const { db } = yield* SqliteDatabase;
          db.run(
            "CREATE TRIGGER reject_user BEFORE INSERT ON turns BEGIN SELECT RAISE(FAIL,'cannot start'); END",
          );
          expect(
            (yield* threads.promoteQueuedTurn(id, result.queuedTurn.id).pipe(Effect.result))._tag,
          ).toBe("Failure");
          expect((yield* threads.listQueuedTurns(id)).map((t) => t.prompt)).toEqual([
            "original",
            "user priority",
          ]);
          expect(db.query("SELECT status FROM turns WHERE origin='agent'").get()).toEqual({
            status: "running",
          });
          db.run("DROP TRIGGER reject_user");
          yield* threads.promoteQueuedTurn(id, result.queuedTurn.id);
        }
        const answer = yield* Effect.promise(() => first);
        expect(answer).toMatchObject({ status: "completed", reply: "real answer" });
        yield* Effect.promise(() => waitUntil(() => calls.includes("resume")));
        expect(calls).toEqual(["partial", "user", "answer", "resume"]);
        expect(
          (yield* bots.readBot(agent.id, 10, "target", answer.messageId)).messages,
        ).toMatchObject([{ reply: "real answer" }]);
      }),
    );
  });

it("returns a queued receipt without waiting during a move and drains on cancellation", async () => {
  const turns = holdTurns();
  await runLinked(temp.make("cancel-"), () =>
    Effect.gen(function* () {
      const { agent } = yield* createProjectAgent(temp.make("moving-"), "target");
      const id = agent.primaryThreadId;
      const threads = yield* ThreadService;
      yield* threads.sendTurn(id, { prompt: "original" });
      yield* Effect.promise(() => waitUntil(() => turns.runTurn.mock.calls.length > 0));
      expect((yield* pickEnvironment(id, "env-ws")).result.kind).toBe("queued");
      const bots = yield* makeBotMessaging;
      const receipt = yield* bots.messageBot({
        bot: agent.id,
        sender,
        message: "late",
        waitMs: 500,
      });
      expect(receipt).toMatchObject({ delivery: "queued", status: "queued" });
      expect((yield* pickEnvironment(id, null)).result.kind).toBe("cancelled");
      turns.release();
      yield* Effect.promise(() => waitUntil(() => turns.runTurn.mock.calls.length === 2));
      expect(turns.runTurn.mock.calls[1]?.[0].prompt).toContain("Answer only the sending agent");
    }),
  );
});

it("drains an earlier private message before a move even when the active turn fails", async () => {
  const turns = holdTurns("failed");
  await runLinked(temp.make("failure-"), (events) =>
    Effect.gen(function* () {
      const { id } = yield* startRunningThread(temp.make("move-"));
      const { db } = yield* SqliteDatabase;
      enqueueTurn(db, { threadId: id, origin: "agent", routing: route, prompt: "earlier" });
      expect((yield* pickEnvironment(id, "env-ws")).result.kind).toBe("queued");
      turns.release();
      yield* awaitThread(events, (t) => t.environment?.id === "env-ws");
      expect((yield* readDetail(id)).turns.at(-1)?.userMessage).toBe("earlier");
    }),
  );
});
