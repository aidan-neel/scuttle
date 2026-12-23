import { afterEach, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import type { ModelSelection, ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { writePendingMove } from "../../src/services/environment/pendingEnvironmentMoveStore.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { enqueueTurn } from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { type AppServices, awaitTurn, createProjectAgent } from "../support/appRun.ts";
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

const NANO: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-haiku-5-5",
  effort: "low",
};

/** Starts an agent's primary thread with a summarizer set, so its handoff asks the provider. */
const startAgentThread = (path: string) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    writeModelStackEnabled(db, true);
    writeModelTierScope(db, { kind: "global" }, { nano: NANO });
    const { agent } = yield* createProjectAgent(path, "repo");
    yield* sendMessage(agent.primaryThreadId, PROMPT);
    return { id: agent.primaryThreadId };
  });

/**
 * Leaves a thread on the workstation as a restart finds it: a move back to this machine waits
 * behind a turn that ended with `lastTurn`, and a message is saved behind it.
 */
const stageRestart = (
  dbPath: string,
  lastTurn: "completed" | "failed",
  thread: "project" | "agent" = "project",
) => {
  const turns = holdTurns();
  turns.release();
  const path = dirs.gitRepo("scuttle-pending-env-repo-").repo;
  return runLinked(
    dirs.make("scuttle-pending-env-"),
    (events) =>
      Effect.gen(function* () {
        const started = thread === "agent" ? startAgentThread(path) : startRunningThread(path);
        const { id } = yield* started;
        yield* awaitTurn(events, { userMessage: PROMPT });

        const { db } = yield* Sqlite.SqliteDatabase;
        const threadId = ThreadId.make(id);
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

/** Restarts on the staged database and runs `body` on the staged thread at once. */
const restart = (
  dbPath: string,
  body: (
    threadId: ThreadId,
    events: ServerPushEvent[],
  ) => Effect.Effect<void, unknown, AppServices>,
) =>
  runLinked(
    dirs.make("scuttle-pending-env-"),
    (events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const row = db
          .query<{ readonly id: string }, [string]>(
            "SELECT thread_id AS id FROM turns WHERE user_message = ?",
          )
          .get(PROMPT);
        if (row === null) return yield* Effect.die("The staged thread is missing.");
        yield* body(ThreadId.make(row.id), events);
      }),
    undefined,
    dbPath,
  );

const movedBack = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    yield* Effect.promise(() =>
      waitUntil(() => readThreadById(db, threadId)?.environment === undefined),
    );
  });

describe("a machine move left waiting by a restart", () => {
  it("applies the move and then runs the saved message before a fresh one", async () => {
    const dbPath = join(dirs.make("scuttle-pending-env-db-"), "scuttle.db");
    await stageRestart(dbPath, "completed");
    restoreTurns();

    holdTurns().release();
    await restart(dbPath, (threadId, events) =>
      Effect.gen(function* () {
        yield* movedBack(threadId);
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

    holdTurns().release();
    await restart(dbPath, (threadId) =>
      Effect.gen(function* () {
        yield* movedBack(threadId);
        yield* Effect.sleep("200 millis");

        const detail = yield* readDetail(threadId);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
        expect((detail.queuedTurns ?? []).map((queued) => queued.prompt)).toEqual([SAVED]);
        expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });

  it("starts the held queue for a message sent while the move writes its handoff", async () => {
    const dbPath = join(dirs.make("scuttle-pending-env-db-"), "scuttle.db");
    await stageRestart(dbPath, "failed", "agent");
    restoreTurns();

    const turns = holdTurns();
    await restart(dbPath, (threadId, events) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => waitUntil(() => turns.runTurn.mock.calls.length === 1));
        expect((yield* sendMessage(threadId, FRESH)).kind).toBe("queued");

        turns.release();
        yield* awaitTurn(events, { userMessage: FRESH });

        const detail = yield* readDetail(threadId);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT, SAVED, FRESH]);
        expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });
});
