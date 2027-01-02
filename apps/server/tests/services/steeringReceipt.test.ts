import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { isObject } from "../../src/providers/guards.ts";
import { makeClaudeStdin } from "../../src/providers/claudeStdin.ts";
import { liveSteer } from "../../src/services/liveSteering.ts";
import { enqueueTurn, readQueuedTurnById } from "../../src/services/threadQueueStore.ts";
import { makeDb, threadId, turnId, insertRunningTurn } from "../support/turnCostHarness.ts";
import { readThreadById, readTurnById } from "../../src/services/threadStore.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import type { ActiveRun } from "../../src/services/turnRunner.ts";

test("an empty Claude write cannot confirm delivery", async () => {
  const stdin = makeClaudeStdin({ write: () => 0, flush: () => 0, end: () => 0 });
  expect(await stdin.steer("hello")).toBe(false);
});
test("a failed Claude flush after an intercepted result closes stdin once", async () => {
  const flushing = Promise.withResolvers<number>();
  const started = Promise.withResolvers<void>();
  let ends = 0;
  const stdin = makeClaudeStdin({
    write: () => 100,
    flush: () => {
      started.resolve();
      return flushing.promise;
    },
    end: () => ++ends,
  });
  const sent = stdin.steer("too late");
  await started.promise;
  expect(stdin.interruptResult()).toBe(true);
  flushing.reject(new Error("pipe closed"));
  expect(await sent).toBe(false);
  expect(stdin.pendingSteer()).toBe(false);
  expect(ends).toBe(1);
  stdin.endTurn("exit");
  expect(ends).toBe(1);
});
test("a flushed Claude write without replay remains unconfirmed on exit", async () => {
  const stdin = makeClaudeStdin({ write: () => 1000, flush: () => 1, end: () => 0 });
  const sent = stdin.steer("hello");
  await Bun.sleep(2);
  stdin.endTurn("process exited");
  expect(await sent).toBe(false);
});
test("Stop after a matching Claude replay keeps the delivery receipt", async () => {
  let replay: unknown;
  const stdin = makeClaudeStdin({
    write(payload) {
      if (typeof payload !== "string") return 0;
      const envelope: unknown = JSON.parse(payload.split("\n")[1]!);
      if (isObject(envelope)) replay = envelope.uuid;
      return payload.length;
    },
    flush: () => 1,
    end: () => 0,
  });
  const sent = stdin.steer("accepted");
  stdin.replay(replay);
  stdin.endTurn("Stop");
  expect(await sent).toBe(true);
});
async function setup() {
  const db = makeDb();
  insertRunningTurn(db, { assistantMessage: "before" });
  const thread = readThreadById(db, threadId)!;
  const controller = new AbortController();
  const eventBus = await Effect.runPromise(Effect.provide(EventBus.EventBus, EventBus.layer));
  const delivery = Promise.withResolvers<boolean>();
  const run: ActiveRun = {
    turnId,
    controller,
    startedWith: thread,
    origin: "user",
    donePromise: Promise.resolve(),
    steer: () => delivery.promise,
  };
  const state = {
    db,
    eventBus,
    activeRuns: new Map([[threadId, run]]),
    pendingApprovals: new Map(),
  };
  return { db, thread, controller, delivery, state };
}
test.each([true, false])(
  "Stop reconciles a reserved message with acceptance %s",
  async (accepted) => {
    const { db, thread, controller, delivery, state } = await setup();
    using _db = db;
    const item = enqueueTurn(db, { threadId, prompt: "new", origin: "user" });
    const operation = Effect.runPromiseExit(liveSteer(state, thread, item, "user", item.id)!);
    await Bun.sleep(2);
    const reserved = !readQueuedTurnById(db, threadId, item.id);
    controller.abort();
    delivery.resolve(accepted);
    await operation;
    expect(!!readQueuedTurnById(db, threadId, item.id)).toBe(!accepted);
    expect(reserved).toBe(true);
    const stored = readTurnById(db, turnId, thread.modelSelection)!;
    expect(stored.userMessage).toBe("go");
    if (accepted)
      expect(stored.steeringMessages).toMatchObject([
        { origin: "user", prompt: "new", assistantMessageOffset: 6 },
      ]);
    else expect(stored.steeringMessages).toBeUndefined();
  },
);
test("worker steering keeps authorship and position apart from the original brief", async () => {
  const { db, thread, delivery, state } = await setup();
  using _db = db;
  delivery.resolve(true);
  await Effect.runPromise(
    liveSteer(state, { ...thread, captainThreadId: thread.id }, { prompt: "revise" }, "agent")!,
  );
  const turn = readTurnById(db, turnId, thread.modelSelection)!;
  expect(turn.userMessage).toBe("go");
  expect(turn.steeringMessages).toMatchObject([
    { origin: "agent", prompt: "revise", assistantMessageOffset: 6 },
  ]);
});
test("dollar skill invocation goes through turn preparation", async () => {
  const { db, thread, state } = await setup();
  using _db = db;
  expect(liveSteer(state, thread, { prompt: "$my-skill hello" }, "user")).toBeUndefined();
});
