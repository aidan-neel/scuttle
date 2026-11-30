import type { Database } from "bun:sqlite";
import type { Agent, SendTurnInput, ThreadTurn, TurnOrigin } from "@scuttle/contracts";
import type { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { listQueuedTurnsByThread } from "../threadQueueStore.ts";
import { readThreadById } from "../threadStore.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import {
  dismissInterruptedWorkers,
  listInterruptedParentThreadIds,
} from "./agentMaintenanceStore.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import {
  hasActiveDelegations,
  hasUnnotifiedResults,
  readDelegationByChildThreadId,
} from "./agentWorkStore.ts";
import type { AgentServiceError } from "./errors.ts";

export const DEFAULT_WAKEUP_DEBOUNCE_MS = 250;

export const DELEGATION_WAKEUP_PROMPT = [
  "Scuttle woke you: every worker you delegated has settled. Their results are in the Scuttle delta for this turn.",
  "Review them now. Call scuttle_thread_read with compact: true only when a summary leaves out something you need.",
  "If the work needs fixes, a follow-up, or verification, start a fresh worker with the right role and end your turn; Scuttle wakes you again when it settles. Use scuttle_task_message only when the old worker holds uncommitted worktree state or a live process.",
  "Otherwise give the user a concise final update.",
].join("\n");

export type SendTurn<Id> = (
  id: Id,
  input: SendTurnInput,
  options?: { readonly origin?: TurnOrigin },
) => Effect.Effect<ThreadTurn, AgentServiceError>;

export const makeDelegationWakeup = (deps: {
  readonly db: Database;
  readonly sendAgentTurn: SendTurn<AgentId>;
  readonly sendThreadTurn: SendTurn<ThreadId>;
  /** Called when a thread's workers have all left active and no wakeup will reach it. */
  readonly onNoWakeup: (threadId: ThreadId) => void;
  readonly debounceMs?: number;
}) => {
  const {
    db,
    sendAgentTurn,
    sendThreadTurn,
    onNoWakeup,
    debounceMs = DEFAULT_WAKEUP_DEBOUNCE_MS,
  } = deps;
  const timers = new Map<ThreadId, ReturnType<typeof setTimeout>>();
  const deferred = new Set<ThreadId>();
  const sending = new Set<ThreadId>();
  let disposed = false;

  const isReady = (parentThreadId: ThreadId, agent: Agent | null): boolean =>
    !hasActiveDelegations(db, parentThreadId) &&
    hasUnnotifiedResults(db, agent ? { agentId: agent.id } : { parentThreadId });

  // Canceling a worker stops it for good, so results it was waiting on must not restart it.
  const isCanceledWorker = (threadId: ThreadId): boolean =>
    readDelegationByChildThreadId(db, threadId)?.status === "canceled";

  const schedule = (parentThreadId: ThreadId) => {
    if (disposed || timers.has(parentThreadId)) return;
    timers.set(
      parentThreadId,
      setTimeout(() => {
        timers.delete(parentThreadId);
        fire(parentThreadId);
      }, debounceMs),
    );
  };

  const fire = (parentThreadId: ThreadId) => {
    if (disposed || sending.has(parentThreadId) || !readThreadById(db, parentThreadId)) return;
    const agent = readAgentByPrimaryThreadId(db, parentThreadId);
    if (isCanceledWorker(parentThreadId)) return;
    if (!isReady(parentThreadId, agent)) {
      if (!hasActiveDelegations(db, parentThreadId)) onNoWakeup(parentThreadId);
      return;
    }
    if (hasRunningTurnOnThread(db, parentThreadId)) {
      deferred.add(parentThreadId);
      return;
    }
    deferred.delete(parentThreadId);
    sending.add(parentThreadId);
    const input: SendTurnInput = { prompt: DELEGATION_WAKEUP_PROMPT };
    const send = agent
      ? sendAgentTurn(agent.id, input, { origin: "system" })
      : sendThreadTurn(parentThreadId, input, { origin: "system" });
    Effect.runFork(
      send.pipe(
        Effect.catch((error) => {
          // A turn's row settles before its run is released, so "already running" can outlive it.
          if (error.message.includes("already has a turn running")) {
            return Effect.sync(() => schedule(parentThreadId));
          }
          return Effect.logWarning(
            `Delegation wakeup for thread ${parentThreadId} was not sent: ${error.message}`,
          ).pipe(Effect.andThen(Effect.sync(() => onNoWakeup(parentThreadId))));
        }),
        Effect.ensuring(Effect.sync(() => sending.delete(parentThreadId))),
      ),
    );
  };

  return {
    /** True while a thread's own workers will start its next turn. */
    awaitsWorkers: (threadId: ThreadId): boolean =>
      hasActiveDelegations(db, threadId) || hasUnnotifiedResults(db, { parentThreadId: threadId }),
    delegationLeftActive: schedule,
    wakeInterruptedCoordinators: () => listInterruptedParentThreadIds(db).forEach(schedule),
    parentTurnSettled: (turn: ThreadTurn) => {
      const wasDeferred = deferred.delete(turn.threadId);
      // Stopping the turn is the user's answer to the wakeup, so the next restart does not repeat it.
      if (turn.status === "interrupted") dismissInterruptedWorkers(db, turn.threadId);
      if (disposed || (!wasDeferred && turn.status !== "completed")) return;
      if (!isReady(turn.threadId, readAgentByPrimaryThreadId(db, turn.threadId))) return;
      // The user's queued message starts next and already carries the delta.
      if (turn.status !== "failed" && listQueuedTurnsByThread(db, turn.threadId).length > 0) {
        deferred.add(turn.threadId);
        return;
      }
      schedule(turn.threadId);
    },
    dispose: () => {
      disposed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      deferred.clear();
    },
  };
};
