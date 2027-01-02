import { nextRoutedTurn, pendingContinuation } from "../agentMessageSteer.ts";
import { hasOpenQuestion } from "../openQuestions.ts";
import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import { takeOwedRestartResumes } from "../restartResumeStore.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import type * as ThreadService from "../ThreadService.ts";
import { listQueuedTurnsByThread } from "../threadQueueStore.ts";
import { MAX_RESTART_RESUMES, RESTART_ERROR } from "./agentMaintenanceStore.ts";
import { readDelegationByChildThreadId } from "./agentWorkStore.ts";
import { listOwedWakeups } from "./owedWakeupStore.ts";

export const THREAD_RESUME_PROMPT = [
  "Scuttle restarted while you were working, which cut off your last turn. Pick up where you left off and finish what was asked.",
  "Check what already happened before you redo anything: the files you changed, the commands that ran, and what the user already saw.",
].join("\n");

/**
 * Picks up the threads a restart cut off. Workers resume through their queued delegations and
 * owed wakeups carry their own turn, so this covers every other local thread. A message the user
 * queued behind the cut-off turn goes first and carries the interruption with it.
 */
export const makeThreadRestartResume = (deps: {
  readonly db: Database;
  readonly threads: ThreadService.ThreadService["Service"];
}) => {
  const { db, threads } = deps;

  const resumeOne = Effect.fn("AgentService.resumeInterruptedThread")(function* (
    threadId: ThreadId,
  ) {
    const queued = nextRoutedTurn(db, listQueuedTurnsByThread(db, threadId));
    if (queued) yield* threads.promoteQueuedTurn(threadId, queued.id);
    else yield* threads.sendTurn(threadId, { prompt: THREAD_RESUME_PROMPT }, { origin: "system" });
    logRuntimeEvent({ event: "thread.resumed", threadId, queued: queued !== undefined });
  });

  const resumeInterruptedThreads = Effect.fn("AgentService.resumeInterruptedThreads")(function* () {
    const owedWakeups = new Set(listOwedWakeups(db));
    const routed = db
      .query<{ thread_id: string }, []>(
        "SELECT DISTINCT thread_id FROM queued_turns WHERE status='queued' AND routing_json IS NOT NULL",
      )
      .all()
      .map((row) => ThreadId.make(row.thread_id));
    const resumable = [...new Set([...takeOwedRestartResumes(db), ...routed])].filter(
      (threadId) =>
        (pendingContinuation(db, threadId) || !owedWakeups.has(threadId)) &&
        isResumable(db, threadId, routed.includes(threadId)),
    );
    yield* Effect.forEach(
      resumable,
      (threadId) =>
        resumeOne(threadId).pipe(
          Effect.catch((error) =>
            Effect.logWarning(`Thread ${threadId} did not resume after the restart.`, error),
          ),
        ),
      { discard: true },
    );
  });

  return { resumeInterruptedThreads };
};

// A thread that restarts keep cutting off is left for the user, so a turn that brings the server
// down cannot restart it forever.
const isResumable = (db: Database, threadId: ThreadId, routed: boolean): boolean => {
  const restarts = countTrailingRestarts(db, threadId);
  return (
    (restarts > 0 || routed) &&
    (!routed || !hasOpenQuestion(db, threadId)) &&
    restarts <= MAX_RESTART_RESUMES &&
    readDelegationByChildThreadId(db, threadId) === null &&
    !isInboundParentThread(db, threadId)
  );
};

const countTrailingRestarts = (db: Database, threadId: ThreadId): number => {
  const latest = db
    .query<{ readonly status: string; readonly error: string | null }, [string, number]>(
      "SELECT status, error FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT ?",
    )
    .all(threadId, MAX_RESTART_RESUMES + 1);
  const firstOther = latest.findIndex(
    (turn) => turn.status !== "interrupted" || turn.error !== RESTART_ERROR,
  );
  return firstOther === -1 ? latest.length : firstOther;
};
