import { afterEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { call } from "../cloud/cloudHarness.ts";
import { awaitTurn } from "../support/appRun.ts";
import {
  awaitThread,
  holdTurns,
  PROMPT,
  pickEnvironment,
  readDetail,
  refusedPick,
  restoreTurns,
  runLinked,
  startRunningThread,
} from "../support/pendingMoveHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

afterEach(restoreTurns);

describe("picking a machine while a turn runs", () => {
  it("queues the move and applies it once the turn completes", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);

        const queued = yield* pickEnvironment(thread.id, "env-ws");
        expect(queued.status).toBe(200);
        expect(queued.result.kind).toBe("queued");
        expect(queued.result.thread.environment).toBeUndefined();
        expect(queued.result.thread.pendingEnvironmentMove?.to).toMatchObject({
          id: "env-ws",
          name: "workstation",
        });
        expect((yield* readDetail(thread.id)).environmentHandoffs).toEqual([]);

        turns.release();
        yield* awaitTurn(events, { userMessage: PROMPT });
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");

        const detail = yield* readDetail(thread.id);
        expect(detail.thread.environment).toMatchObject({ id: "env-ws", name: "workstation" });
        expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
  });

  it("applies the move before a follow-up queued behind the same turn", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");
        const followUp = yield* call("POST", `/api/threads/${thread.id}/turns`, {
          prompt: "Now add tests",
          mode: "queue",
        });
        expect(followUp.body).toMatchObject({ kind: "queued" });

        turns.release();
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
        yield* Effect.sleep("200 millis");

        const detail = yield* readDetail(thread.id);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
        expect((detail.queuedTurns ?? []).map((queued) => queued.prompt)).toEqual([
          "Now add tests",
        ]);
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
  });

  it("applies the move when the turn is interrupted", async () => {
    holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");

        yield* call("POST", `/api/threads/${thread.id}/interrupt`);
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");

        expect((yield* readDetail(thread.id)).thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });

  it("cancels the queued move when the current machine is picked again", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");

        const cancelled = yield* pickEnvironment(thread.id, null);
        expect(cancelled.result.kind).toBe("cancelled");
        expect(cancelled.result.thread.pendingEnvironmentMove).toBeUndefined();

        turns.release();
        yield* awaitTurn(events, { userMessage: PROMPT });

        const detail = yield* readDetail(thread.id);
        expect(detail.thread.environment).toBeUndefined();
        expect(detail.environmentHandoffs).toEqual([]);
      }),
    );
  });

  it("moves at once when no turn is running", async () => {
    const turns = holdTurns();
    turns.release();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* awaitTurn(events, { userMessage: PROMPT });

        const moved = yield* pickEnvironment(thread.id, "env-ws");
        expect(moved.status).toBe(200);
        expect(moved.result.kind).toBe("moved");
        expect(moved.result.thread.environment).toMatchObject({
          id: "env-ws",
          name: "workstation",
        });
        expect(moved.result.thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });

  it("refuses an unknown thread and a machine the account hasn't linked", async () => {
    holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(dirs.make("scuttle-pending-env-"), () =>
      Effect.gen(function* () {
        const missing = yield* refusedPick("nope", "env-ws");
        expect(missing.status).toBe(404);

        const thread = yield* startRunningThread(path);
        const unlinked = yield* refusedPick(thread.id, "env-missing");
        expect(unlinked.status).toBe(400);
        expect((yield* readDetail(thread.id)).thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });
});
