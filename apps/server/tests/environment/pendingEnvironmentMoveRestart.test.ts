import { afterEach, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import type { ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { writePendingMove } from "../../src/services/environment/pendingEnvironmentMoveStore.ts";
import { enqueueTurn } from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { type AppServices, awaitTurn } from "../support/appRun.ts";
import {
  holdTurns,
  PROMPT,
  readDetail,
  restoreTurns,
  runLinked,
  sendMessage,
  startRunningThread,
} from "../support/pendingMoveHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const dirs = useTempDirs();

afterEach(restoreTurns);

const SAVED = "Now add tests";
const FRESH = "Then update the docs";

/**
 * Leaves a thread on the workstation as a restart finds it: a move back to this machine waits
 * behind a turn that ended with `lastTurn`, and a message is saved behind it.
 */
const stageRestart = (dbPath: string, lastTurn: "completed" | "failed") => {
  const turns = holdTurns();
  turns.release();
  const path = dirs.make("scuttle-pending-env-repo-");
  return runLinked(
    dirs.make("scuttle-pending-env-"),
    (events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* awaitTurn(events, { userMessage: PROMPT });

        const { db } = yield* Sqlite.SqliteDatabase;
        const threadId = ThreadId.make(thread.id);
        db.run("UPDATE turns SET status = ? WHERE thread_id = ?", [lastTurn, threadId]);
        db.run(
          "UPDATE threads SET environment_id = 'env-ws', environment_name = 'workstation' WHERE id = ?",
          [threadId],
        );
        writePendingMove(db, threadId, { to: null, queuedAt: new Date().toISOString() });
        enqueueTurn(db, { threadId, prompt: SAVED });
      }),
    undefined,
    dbPath,
  );
};

const restart = (
  dbPath: string,
  body: (
    threadId: ThreadId,
    events: ServerPushEvent[],
  ) => Effect.Effect<void, unknown, AppServices>,
) => {
  holdTurns().release();
  return runLinked(
    dirs.make("scuttle-pending-env-"),
    (events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const row = db.query<{ readonly id: string }, []>("SELECT id FROM threads").get();
        if (row === null) return yield* Effect.die("The staged thread is missing.");
        const threadId = ThreadId.make(row.id);
        yield* Effect.promise(() =>
          waitUntil(() => readThreadById(db, threadId)?.environment === undefined),
        );
        yield* body(threadId, events);
      }),
    undefined,
    dbPath,
  );
};

describe("a machine move left waiting by a restart", () => {
  it("applies the move and then runs the saved message before a fresh one", async () => {
    const dbPath = join(dirs.make("scuttle-pending-env-db-"), "scuttle.db");
    await stageRestart(dbPath, "completed");
    restoreTurns();

    await restart(dbPath, (threadId, events) =>
      Effect.gen(function* () {
        yield* sendMessage(threadId, FRESH, "queue");
        yield* awaitTurn(events, { userMessage: FRESH });

        const detail = yield* readDetail(threadId);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT, SAVED, FRESH]);
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
  });

  it("applies the move but keeps the saved message held when the last turn failed", async () => {
    const dbPath = join(dirs.make("scuttle-pending-env-db-"), "scuttle.db");
    await stageRestart(dbPath, "failed");
    restoreTurns();

    await restart(dbPath, (threadId) =>
      Effect.gen(function* () {
        yield* Effect.sleep("200 millis");

        const detail = yield* readDetail(threadId);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
        expect((detail.queuedTurns ?? []).map((queued) => queued.prompt)).toEqual([SAVED]);
        expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });
});
