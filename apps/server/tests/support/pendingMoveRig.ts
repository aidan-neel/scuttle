import {
  type EnvironmentHandoff,
  EnvironmentHandoffId,
  EnvironmentId,
  type ThreadStatus,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { makePendingEnvironmentMoves } from "../../src/services/environment/pendingEnvironmentMoves.ts";
import {
  readPendingMoveRequestId,
  writePendingMove,
} from "../../src/services/environment/pendingEnvironmentMoveStore.ts";
import { EnvironmentMoveError } from "../../src/services/environment/threadEnvironmentMove.ts";
import { makeThreadTurnBoundary } from "../../src/services/threadTurnBoundary.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeDb, threadId } from "./turnCostHarness.ts";
import { waitUntil } from "./wait.ts";

const WORKSTATION = { id: EnvironmentId.make("env-ws"), name: "workstation" };

type Answer = "moved" | "unavailable";

/**
 * Runs the waiting-move service on one idle thread with a move to the workstation saved. Every
 * attempt to apply the move waits until the test answers it, and the queue drain only records
 * that it ran. A drain asked of the turn boundary runs the queue drain, as the real wiring does.
 */
export const makePendingMoveRig = (retryDelaysMs: ReadonlyArray<number>) => {
  const db = makeDb();
  db.run(`UPDATE threads SET status_json = '{"kind":"idle"}'`);
  writePendingMove(db, threadId, { to: WORKSTATION, queuedAt: new Date().toISOString() });

  const attempts: Array<(answer: Answer) => void> = [];
  const statuses: ThreadStatus[] = [];
  let drains = 0;
  let drainRequests = 0;

  const moveAtTurnEnd = (_: unknown, __: unknown, requestId: string | null) =>
    Effect.flatMap(
      Effect.promise(() => new Promise<Answer>((resolve) => attempts.push(resolve))),
      (answer) => {
        if (answer === "unavailable") {
          return Effect.fail(
            new EnvironmentMoveError({ reason: "unavailable", detail: "The directory is down." }),
          );
        }
        if (readPendingMoveRequestId(db, threadId) === requestId)
          writePendingMove(db, threadId, null);
        const thread = readThreadById(db, threadId);
        if (thread === null) return Effect.die("The thread is gone.");
        const handoff: EnvironmentHandoff = {
          id: EnvironmentHandoffId.make(`handoff-${attempts.length}`),
          threadId,
          afterTurnId: null,
          from: null,
          to: WORKSTATION,
          fromCwd: thread.cwd,
          toCwd: thread.cwd,
          summary: "",
          createdAt: new Date().toISOString(),
        };
        return Effect.succeed({ thread, handoff });
      },
    );

  const boundary = makeThreadTurnBoundary((id) => {
    drainRequests += 1;
    void drainQueue(id);
  });
  const moves = makePendingEnvironmentMoves({
    db,
    eventBus: {
      publish: () => Effect.void,
      publishSync: () => undefined,
      subscribe: () => () => undefined,
    },
    activeRuns: new Map(),
    boundary,
    getProject: () => Effect.die("Not used."),
    resolveEnvironment: (choice) => Effect.succeed(choice === null ? null : WORKSTATION),
    updateThreadStatus: (_, status) => {
      statuses.push(status);
      return null;
    },
    moveNow: moveAtTurnEnd,
    moveAtTurnEnd,
    drainQueue: (id) => drainQueue(id),
    retryDelaysMs,
  });

  const drainQueue = (id: typeof threadId) =>
    boundary.run(id, async () => {
      const outcome = await moves.applyPending(id, "drain");
      if (outcome.kind === "moved" || outcome.kind === "none") drains += 1;
    });

  return {
    moves,
    statuses,
    drains: () => drains,
    drainRequests: () => drainRequests,
    /** Picks this machine, the one the thread already runs on, which cancels the waiting move. */
    cancel: () => Effect.runPromise(moves.request(threadId, { targetEnvironmentId: null })),
    /** Drains the queue as a turn end or a send does: applies the move, then starts the queue. */
    drainQueue: () => drainQueue(threadId),
    /** Answers the nth attempt (1-based) once it has started. */
    answer: async (n: number, answer: Answer) => {
      await waitUntil(() => attempts.length >= n);
      attempts[n - 1]?.(answer);
    },
    attempts: () => attempts.length,
    pendingMove: () => readThreadById(db, threadId)?.pendingEnvironmentMove,
    threadId,
  };
};
