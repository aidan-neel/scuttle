import type { Database } from "bun:sqlite";
import type {
  AgentDelegation,
  PendingApproval,
  QueuedTurn,
  SendTurnInput,
  Thread,
  ThreadTurn,
  TurnOrigin,
} from "@scuttle/contracts";
import type { AgentId, ThreadId } from "@scuttle/shared/ids";
import {
  isPartialWakeup,
  LEGACY_REVIEW_LINE,
  PARTIAL_WAKEUP_PROMPT,
} from "@scuttle/shared/partialWakeup";
import * as Effect from "effect/Effect";
import { isRunPaused } from "../governance/runGovernor.ts";
import { isInboundParentThread } from "../environment/remote/inboundParents.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { listQueuedTurnsByThread } from "../threadQueueStore.ts";
import { readThreadById } from "../threadStore.ts";
import { readLatestTurnPrompt } from "../turnQueries.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { REVIEW_RULE } from "./agentOrchestration.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import {
  hasActiveDelegations,
  hasUnnotifiedCancel,
  hasUnnotifiedResults,
  readDelegationByChildThreadId,
} from "./agentWorkStore.ts";
import type { AgentServiceError } from "./errors.ts";
import {
  awaitFinalWakeup,
  awaitsFinalWakeup,
  forgetFinalWakeup,
  forgetOwedWakeup,
  listOwedWakeups,
  oweWakeup,
} from "./owedWakeupStore.ts";

export { PARTIAL_WAKEUP_PROMPT };

const DEFAULT_WAKEUP_DEBOUNCE_MS = 250;
// While other workers run, a longer wait lets results that land close together share one wakeup.
const PARTIAL_DEBOUNCE_FACTOR = 12;

const previousWakeupPrompt = (nextWorkerStep: string): string =>
  [
    "Scuttle woke you: every worker you delegated has settled. Review the new results in the Scuttle delta against the user's full request. Call scuttle_thread_read with compact: true only if a summary lacks needed detail.",
    "Verify work marked needs_review before relying on it. Leave canceled work alone unless repeated server restarts interrupted it and it is still needed. In that case, resume it with scuttle_task_message.",
    `Check for fixes, follow-ups, verification, and other requested items or PRs still left. Continue right away without asking again. ${nextWorkerStep} Reuse a settled worker only for uncommitted worktree state or a live process.`,
    "Give the user a concise final update only when the entire request is complete or genuinely blocked on a user decision or irreversible action.",
  ].join("\n");

const settledWakeupPrompt = (remainingWork: string): string =>
  [
    "Scuttle woke you: every worker you delegated has settled. Compare the Scuttle delta with the user's full request. Call scuttle_thread_read with compact: true only for missing details.",
    REVIEW_RULE,
    "Verify needs_review before relying on it. Leave canceled work alone unless repeated server restarts interrupted needed work. Resume that work with scuttle_task_message.",
    `If requested work remains, continue right away without asking again. ${remainingWork} Reuse a settled worker only for uncommitted worktree state or a live process.`,
    "Give a concise final update only when the entire request is complete or genuinely blocked on a user decision or irreversible action.",
  ].join("\n");

export const DELEGATION_WAKEUP_PROMPT = settledWakeupPrompt(
  "Do what is small yourself. Start a fresh worker only for a larger independent task.",
);

/** A captain only coordinates, so it gives whatever is left to a worker. */
export const CAPTAIN_WAKEUP_PROMPT = settledWakeupPrompt(
  "Start a fresh worker only for outstanding tasks or specific gaps.",
);

const PREVIOUS_DELEGATION_WAKEUP_PROMPT = previousWakeupPrompt(
  "Start a fresh worker, sized to the task, for each item left.",
);

// Wakeup turns persisted before delegation became the default still carry this prompt.
const INLINE_DEFAULT_WAKEUP_PROMPT = previousWakeupPrompt(
  "Work inline or, if the workflow calls for it, start a fresh worker.",
);

// Turns persisted before an upgrade are identified by their exact prompt.
const LEGACY_DELEGATION_WAKEUP_PROMPT = [
  "Scuttle woke you: every worker you delegated has settled. The results you have not seen yet are in the Scuttle delta for this turn.",
  LEGACY_REVIEW_LINE,
  "A worker marked canceled did not finish. If server restarts kept interrupting it, resume it with scuttle_task_message when its work is still needed. Otherwise it was stopped on purpose, so leave its work.",
  "A worker marked needs_review said it was done, but Scuttle could not verify the work; its summary starts with why. Check that work before you rely on it.",
  "If the work needs fixes, a follow-up, or verification, start a fresh worker with the right role and end your turn; Scuttle wakes you again when it settles. Use scuttle_task_message only when the old worker holds uncommitted worktree state or a live process.",
  "Otherwise give the user a concise final update.",
].join("\n");

const WAKEUP_PROMPTS: ReadonlySet<string> = new Set([
  DELEGATION_WAKEUP_PROMPT,
  CAPTAIN_WAKEUP_PROMPT,
  PREVIOUS_DELEGATION_WAKEUP_PROMPT,
  INLINE_DEFAULT_WAKEUP_PROMPT,
  LEGACY_DELEGATION_WAKEUP_PROMPT,
]);

const isWakeup = (turn: ThreadTurn): boolean =>
  isPartialWakeup(turn.origin, turn.userMessage) ||
  (turn.origin === "system" && WAKEUP_PROMPTS.has(turn.userMessage));

export type SendTurn<Id> = (
  id: Id,
  input: SendTurnInput,
  options?: { readonly origin?: TurnOrigin },
) => Effect.Effect<ThreadTurn, AgentServiceError>;

type WakeupReason = "stop_all" | "worker_settled" | "all_workers_settled" | "approval_pending";

interface PendingWakeup {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly dueAt: number;
}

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
  const timers = new Map<ThreadId, PendingWakeup>();
  const deferred = new Set<ThreadId>();
  const sending = new Set<ThreadId>();
  const stopNotes = new Map<ThreadId, string>();
  const approvalNotes = new Map<ThreadId, string>();
  const queuedReasons = new Map<ThreadId, WakeupReason>();
  let disposed = false;

  const hasNews = (parentThreadId: ThreadId): boolean => {
    if (stopNotes.has(parentThreadId) || approvalNotes.has(parentThreadId)) return true;
    const agent = readAgentByPrimaryThreadId(db, parentThreadId);
    const owner = agent ? { agentId: agent.id } : { parentThreadId };
    if (hasUnnotifiedResults(db, owner)) return true;
    return (
      awaitsFinalWakeup(db, parentThreadId) &&
      !hasActiveDelegations(db, parentThreadId) &&
      (hasUnnotifiedCancel(db, owner) ||
        // The last worker settled while this wakeup was starting, so its result was already in it.
        isPartialWakeup("system", readLatestTurnPrompt(db, parentThreadId) ?? ""))
    );
  };

  const forget = (parentThreadId: ThreadId) => {
    stopNotes.delete(parentThreadId);
    approvalNotes.delete(parentThreadId);
    queuedReasons.delete(parentThreadId);
    forgetOwedWakeup(db, parentThreadId);
    if (!hasActiveDelegations(db, parentThreadId)) forgetFinalWakeup(db, parentThreadId);
  };

  // Canceling a worker stops it for good, so results it was waiting on must not restart it.
  const isCanceledWorker = (threadId: ThreadId): boolean =>
    readDelegationByChildThreadId(db, threadId)?.status === "canceled";

  const wakeupReason = (threadId: ThreadId, hasActiveWorkers: boolean): WakeupReason => {
    if (stopNotes.has(threadId)) return "stop_all";
    if (approvalNotes.has(threadId)) return "approval_pending";
    return hasActiveWorkers ? "worker_settled" : "all_workers_settled";
  };

  // A wakeup held by a running turn is armed again when that turn ends, but it is still one wakeup.
  const logQueued = (parentThreadId: ThreadId, hasActiveWorkers: boolean) => {
    const reason = wakeupReason(parentThreadId, hasActiveWorkers);
    if (queuedReasons.get(parentThreadId) === reason) return;
    queuedReasons.set(parentThreadId, reason);
    logRuntimeEvent({ event: "wakeup.queued", threadId: parentThreadId, reason });
  };

  const startTimer = (parentThreadId: ThreadId) => {
    const hasActiveWorkers = hasActiveDelegations(db, parentThreadId);
    const delayMs =
      wakeupReason(parentThreadId, hasActiveWorkers) === "worker_settled"
        ? debounceMs * PARTIAL_DEBOUNCE_FACTOR
        : debounceMs;
    const dueAt = performance.now() + delayMs;
    const pending = timers.get(parentThreadId);
    if (pending && pending.dueAt <= dueAt) return;
    clearTimeout(pending?.timer);
    const timer = setTimeout(() => {
      timers.delete(parentThreadId);
      Effect.runFork(
        Effect.sync(() => fire(parentThreadId)).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning(
              `Delegation wakeup for thread ${parentThreadId} was not sent.`,
              cause,
            ),
          ),
        ),
      );
    }, delayMs);
    timers.set(parentThreadId, { timer, dueAt });
    logQueued(parentThreadId, hasActiveWorkers);
  };

  const cancelTimer = (parentThreadId: ThreadId) => {
    clearTimeout(timers.get(parentThreadId)?.timer);
    timers.delete(parentThreadId);
  };

  const schedule = (parentThreadId: ThreadId) => {
    try {
      if (isInboundParentThread(db, parentThreadId)) return;
      if (!disposed) startTimer(parentThreadId);
      oweWakeup(db, parentThreadId);
    } catch (error) {
      Effect.runFork(
        Effect.logWarning(
          `The wakeup for thread ${parentThreadId} is lost if the server stops before it is sent.`,
          error,
        ),
      );
    }
  };

  const settledWithoutWakeup = (parentThreadId: ThreadId) => {
    if (hasActiveDelegations(db, parentThreadId)) return;
    onNoWakeup(parentThreadId);
    // A worker reports without its wakeup, so a restart has nothing left to repeat.
    if (readDelegationByChildThreadId(db, parentThreadId)) forget(parentThreadId);
  };

  const fire = (parentThreadId: ThreadId) => {
    if (disposed) return;
    const parent = readThreadById(db, parentThreadId);
    if (!parent) return;
    if (sending.has(parentThreadId)) {
      deferred.add(parentThreadId);
      return;
    }
    if (isInboundParentThread(db, parentThreadId) || isCanceledWorker(parentThreadId))
      return forget(parentThreadId);
    if (!hasNews(parentThreadId)) {
      forget(parentThreadId);
      return settledWithoutWakeup(parentThreadId);
    }
    if (hasRunningTurnOnThread(db, parentThreadId)) {
      deferred.add(parentThreadId);
      return;
    }
    deferred.delete(parentThreadId);
    queuedReasons.delete(parentThreadId);
    sending.add(parentThreadId);
    const stopNote = stopNotes.get(parentThreadId);
    const approvalNote = approvalNotes.get(parentThreadId);
    const reason = wakeupReason(parentThreadId, hasActiveDelegations(db, parentThreadId));
    const isPartial = reason === "worker_settled";
    const agent = readAgentByPrimaryThreadId(db, parentThreadId);
    const settledPrompt = parent.captain ? CAPTAIN_WAKEUP_PROMPT : DELEGATION_WAKEUP_PROMPT;
    const input: SendTurnInput = {
      prompt: stopNote ?? approvalNote ?? (isPartial ? PARTIAL_WAKEUP_PROMPT : settledPrompt),
    };
    const send = agent
      ? sendAgentTurn(agent.id, input, { origin: "system" })
      : sendThreadTurn(parentThreadId, input, { origin: "system" });
    Effect.runFork(
      send.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            logRuntimeEvent({ event: "wakeup.sent", threadId: parentThreadId, reason });
            if (stopNote !== undefined) stopNotes.delete(parentThreadId);
            if (approvalNote !== undefined) approvalNotes.delete(parentThreadId);
            if (isPartial) awaitFinalWakeup(db, parentThreadId);
          }),
        ),
        Effect.catch((error) => {
          // A turn's row settles before its run is released, so "already running" can outlive it.
          if (error.message.includes("already has a turn running")) {
            return Effect.sync(() => schedule(parentThreadId));
          }
          // The user may continue the run, so the wakeup stays owed.
          if (isRunPaused(error)) return Effect.void;
          return Effect.logWarning(
            `Delegation wakeup for thread ${parentThreadId} was not sent: ${error.message}`,
          ).pipe(
            Effect.andThen(
              Effect.sync(() => {
                stopNotes.delete(parentThreadId);
                approvalNotes.delete(parentThreadId);
                settledWithoutWakeup(parentThreadId);
              }),
            ),
          );
        }),
        Effect.ensuring(Effect.sync(() => sending.delete(parentThreadId))),
      ),
    );
  };

  // A message that replaces the wakeup leaves the thread running.
  const isStoppedWakeup = (turn: ThreadTurn): boolean =>
    turn.status === "interrupted" &&
    isWakeup(turn) &&
    readThreadById(db, turn.threadId)?.status.kind === "idle";

  const approvalPrompt = (delegation: AgentDelegation, approval: PendingApproval): string => {
    const label =
      delegation.key === undefined
        ? `"${delegation.title}"`
        : `${delegation.key} ("${delegation.title}")`;
    const command = approval.command ? ` Command: \`${approval.command}\`.` : "";
    return [
      `Scuttle woke you: worker ${label} (delegation ${delegation.id}) is waiting on a permission prompt: ${approval.title}.${command}`,
      `Review it with scuttle_task_status, then call scuttle_task_approve with {"delegationId":"${delegation.id}","approvalId":"${approval.id}","decision":"allow"|"deny"} (add "reason" when denying), or tell the user to answer it. Only the user can answer questions; use scuttle_task_answer for those.`,
      "After approving or denying, continue independent work. End your turn only when nothing else can proceed. Scuttle wakes you again when the worker settles.",
    ].join("\n");
  };

  return {
    /** True while a thread's own workers will start its next turn. */
    awaitsWorkers: (threadId: ThreadId): boolean =>
      hasActiveDelegations(db, threadId) || hasNews(threadId),
    delegationLeftActive: schedule,
    notifyApproval: (delegation: AgentDelegation, approval: PendingApproval) => {
      if (disposed) return;
      const parentThreadId = delegation.parentThreadId;
      if (approvalNotes.has(parentThreadId)) return;
      approvalNotes.set(parentThreadId, approvalPrompt(delegation, approval));
      schedule(parentThreadId);
    },
    clearApproval: (parentThreadId: ThreadId) => {
      if (!approvalNotes.delete(parentThreadId)) return;
      if (hasNews(parentThreadId)) return;
      cancelTimer(parentThreadId);
      deferred.delete(parentThreadId);
    },
    /** The user stopped this thread, so the workers it stopped with it must not wake it. */
    silence: (threadId: ThreadId) => {
      cancelTimer(threadId);
      deferred.delete(threadId);
      forget(threadId);
    },
    /** The user stopped this thread's workers but not the thread, so it hears why in place of a wakeup. */
    noteStoppedWorkers: (threadId: ThreadId, note: string) => {
      stopNotes.set(threadId, note);
      schedule(threadId);
    },
    wakeOwedCoordinators: (among?: ReadonlyArray<ThreadId>) =>
      listOwedWakeups(db)
        .filter((id) => among?.includes(id) ?? true)
        .forEach(startTimer),
    parentTurnSettled: (turn: ThreadTurn) => {
      const { threadId, status } = turn;
      const wasDeferred = deferred.delete(threadId);
      // The user's answer to a wakeup can be to stop it, so nothing sends it again.
      if (isStoppedWakeup(turn)) {
        forget(threadId);
        return cancelTimer(threadId);
      }
      if (disposed || (!wasDeferred && status !== "completed")) return;
      if (!hasNews(threadId)) return forget(threadId);
      // The user's queued message starts next and already carries the delta.
      if (status !== "failed" && listQueuedTurnsByThread(db, threadId).length > 0) {
        deferred.add(threadId);
        oweWakeup(db, threadId);
        return;
      }
      schedule(threadId);
    },
    /** A queued message that was to carry the results could not start, so a wakeup carries them. */
    threadStatusChanged: (thread: Thread) => {
      if (thread.status.kind === "error" && deferred.has(thread.id)) schedule(thread.id);
    },
    /** The queued message that was to carry the results is gone, or its turn now runs. */
    queueChanged: (threadId: ThreadId, queued: ReadonlyArray<QueuedTurn>) => {
      if (queued.length === 0 && deferred.has(threadId)) schedule(threadId);
    },
    dispose: () => {
      disposed = true;
      for (const { timer } of timers.values()) clearTimeout(timer);
      timers.clear();
      deferred.clear();
      stopNotes.clear();
      approvalNotes.clear();
      queuedReasons.clear();
    },
  };
};
