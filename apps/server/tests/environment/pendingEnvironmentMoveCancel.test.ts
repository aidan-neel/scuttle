import { afterEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { json } from "../cloud/cloudHarness.ts";
import { awaitTurn } from "../support/appRun.ts";
import {
  environmentLookups,
  holdTurns,
  PROMPT,
  pickEnvironment,
  readDetail,
  restoreTurns,
  runLinked,
  sendMessage,
  startRunningThread,
} from "../support/pendingMoveHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

afterEach(restoreTurns);

const FOLLOW_UP = "Now add tests";

describe("cancelling a machine move that waits to retry", () => {
  it("starts the queued message once the current machine is picked again", async () => {
    const turns = holdTurns();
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
          yield* lookups.reached(2);

          const cancelled = yield* pickEnvironment(thread.id, null);
          expect(cancelled.result.kind).toBe("cancelled");
          yield* awaitTurn(events, { userMessage: FOLLOW_UP });

          const detail = yield* readDetail(thread.id);
          expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT, FOLLOW_UP]);
          expect(detail.thread.environment).toBeUndefined();
          expect(detail.environmentHandoffs).toEqual([]);
        }),
      lookups.handler,
    );
  });
});
