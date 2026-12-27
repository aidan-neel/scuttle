import { afterEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { json } from "../cloud/cloudHarness.ts";
import { awaitTurn } from "../support/appRun.ts";
import {
  awaitThread,
  environmentLookups,
  heldLookup,
  holdTurns,
  PROMPT,
  pickEnvironment,
  readDetail,
  refusedPick,
  restoreTurns,
  runLinked,
  sendMessage,
  startRunningThread,
} from "../support/pendingMoveHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

afterEach(restoreTurns);

const FOLLOW_UP = "Now add tests";

describe("the turn boundary of a queued machine move", () => {
  it("queues a message sent while the move applies, so it never runs on the old machine", async () => {
    const turns = holdTurns();
    const apply = heldLookup();
    const lookups = environmentLookups((n) => (n === 2 ? apply.response : undefined));
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          turns.release();
          yield* lookups.reached(2);

          expect((yield* sendMessage(thread.id, FOLLOW_UP)).kind).toBe("queued");

          apply.open();
          yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
          const detail = yield* readDetail(thread.id);
          expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
          expect(detail.environmentHandoffs).toHaveLength(1);
        }),
      lookups.handler,
    );
  });

  it("moves at once when the turn ends while the machine is being looked up", async () => {
    const turns = holdTurns();
    const pick = heldLookup();
    const lookups = environmentLookups((n) => (n === 1 ? pick.response : undefined));
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          const picking = yield* Effect.forkChild(pickEnvironment(thread.id, "env-ws"));
          yield* lookups.reached(1);
          turns.release();
          yield* awaitTurn(events, { userMessage: PROMPT });
          yield* awaitThread(events, (next) => next.status.kind === "idle");

          pick.open();
          const picked = yield* Fiber.join(picking);
          expect(picked.result.kind).toBe("moved");

          const detail = yield* readDetail(thread.id);
          expect(detail.thread.environment).toMatchObject({ id: "env-ws" });
          expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
        }),
      lookups.handler,
    );
  });

  it("refuses to cancel a move that is already applying, then finishes it", async () => {
    const turns = holdTurns();
    const apply = heldLookup();
    const lookups = environmentLookups((n) => (n === 2 ? apply.response : undefined));
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          turns.release();
          yield* lookups.reached(2);

          const cancel = yield* refusedPick(thread.id, null);
          expect(cancel.status).toBe(409);
          expect(cancel.error).toContain("already moving to workstation");

          apply.open();
          yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
          expect((yield* readDetail(thread.id)).environmentHandoffs).toHaveLength(1);
        }),
      lookups.handler,
    );
  });

  it("keeps the thread in place when its waiting move is replaced during the handoff", async () => {
    const turns = holdTurns();
    const apply = heldLookup();
    const lookups = environmentLookups((n) => (n === 2 ? apply.response : undefined));
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          yield* sendMessage(thread.id, FOLLOW_UP);
          turns.release();
          yield* lookups.reached(2);

          const { db } = yield* Sqlite.SqliteDatabase;
          db.run("UPDATE threads SET pending_environment_request_id = 'replaced' WHERE id = ?", [
            thread.id,
          ]);
          apply.open();
          yield* awaitTurn(events, { userMessage: FOLLOW_UP });

          const detail = yield* readDetail(thread.id);
          expect(detail.thread.environment).toBeUndefined();
          expect(detail.environmentHandoffs).toEqual([]);
        }),
      lookups.handler,
    );
  });
});

describe("a queued machine move that fails", () => {
  it("keeps the move and holds new messages when the directory is briefly unreachable", async () => {
    const turns = holdTurns();
    const retry = heldLookup();
    const lookups = environmentLookups((n) => {
      if (n === 2) return json({ error: "unavailable" }, 503);
      return n === 3 ? retry.response : undefined;
    });
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          turns.release();
          yield* lookups.reached(2);

          expect((yield* sendMessage(thread.id, FOLLOW_UP)).kind).toBe("queued");
          yield* lookups.reached(3);
          const waiting = yield* readDetail(thread.id);
          expect(waiting.thread.pendingEnvironmentMove?.to).toMatchObject({ id: "env-ws" });
          expect(waiting.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
          expect((waiting.queuedTurns ?? []).map((queued) => queued.prompt)).toEqual([FOLLOW_UP]);

          retry.open();
          yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
          const moved = yield* readDetail(thread.id);
          expect(moved.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
          expect(moved.environmentHandoffs).toHaveLength(1);
        }),
      lookups.handler,
    );
  });

  it("keeps the move through more sends than it has retries while the directory is down", async () => {
    const turns = holdTurns();
    const lookups = environmentLookups((n) =>
      n >= 2 ? json({ error: "unavailable" }, 503) : undefined,
    );
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      () =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          turns.release();
          yield* lookups.reached(2);

          for (const n of [3, 4, 5, 6, 7, 8, 9]) {
            expect((yield* sendMessage(thread.id, `Message ${n}`)).kind).toBe("queued");
            yield* lookups.reached(n);
          }

          const detail = yield* readDetail(thread.id);
          expect(detail.thread.pendingEnvironmentMove?.to).toMatchObject({ id: "env-ws" });
          expect(detail.thread.status.kind).not.toBe("error");
          expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
        }),
      lookups.handler,
    );
  });

  it("sends the held queue along when it moves on a retry after a failed turn", async () => {
    const turns = holdTurns("failed");
    const lookups = environmentLookups((n) =>
      n === 2 ? json({ error: "unavailable" }, 503) : undefined,
    );
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          expect((yield* sendMessage(thread.id, FOLLOW_UP, "queue")).kind).toBe("queued");
          turns.release();
          yield* lookups.reached(3);
          yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
          yield* Effect.sleep("200 millis");

          const detail = yield* readDetail(thread.id);
          expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
          expect(detail.queuedTurns).toEqual([]);
          expect(detail.environmentHandoffs).toHaveLength(1);
        }),
      lookups.handler,
    );
  }, 15_000);

  it("stops the move, says why, and stays put when the machine is no longer linked", async () => {
    const turns = holdTurns();
    const lookups = environmentLookups((n) => (n === 2 ? json({ environments: [] }) : undefined));
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(
      dirs.make("scuttle-pending-env-"),
      (events) =>
        Effect.gen(function* () {
          const thread = yield* startRunningThread(path);
          yield* pickEnvironment(thread.id, "env-ws");
          turns.release();
          yield* awaitThread(events, (next) => next.status.kind === "error");

          const detail = yield* readDetail(thread.id);
          const reason = expect.stringContaining("Could not move this thread to workstation");
          expect(detail.thread.pendingEnvironmentMove?.failure).toEqual(reason);
          expect(detail.thread.environment).toBeUndefined();
          expect(detail.thread.status).toMatchObject({ kind: "error", message: reason });

          yield* pickEnvironment(thread.id, null);
          const dropped = yield* readDetail(thread.id);
          expect(dropped.thread.pendingEnvironmentMove).toBeUndefined();
          expect(dropped.thread.status.kind).toBe("idle");
        }),
      lookups.handler,
    );
  });
});
