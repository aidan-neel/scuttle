import type { Database } from "bun:sqlite";
import type { AgentDelegation, QueuedTurn } from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import { cancelAutomatedQueuedTurns, listQueuedTurnsByThread } from "../threadQueueStore.ts";
import type * as ThreadService from "../ThreadService.ts";
import { readThreadById } from "../threadStore.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import type { WorkerSlots } from "./agentWorkerSlots.ts";
import { readDelegationByDelegationId, updateDelegationRow } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";
import { isHeld } from "./workerHold.ts";

const REOPENABLE = new Set<AgentDelegation["status"]>(["completed", "needs_review", "failed"]);

export const isReopenable = (delegation: AgentDelegation): boolean =>
  REOPENABLE.has(delegation.status);

export const reopenDelegationRow = (db: Database, delegation: AgentDelegation): AgentDelegation => {
  db.prepare(
    "UPDATE agent_delegations SET status = 'running', result_summary = NULL, completed_at = NULL, parent_notified_at = NULL, held_turn_id = NULL WHERE id = ?",
  ).run(delegation.id);
  const {
    resultSummary: _summary,
    completedAt: _completed,
    parentNotifiedAt: _notified,
    ...rest
  } = delegation;
  return { ...rest, status: "running" };
};

/**
 * True while a thread's queue will start its next turn by itself. A failed turn, or a queued
 * message that could not start, leaves the thread in error and holds the queue.
 */
export const continuesWithQueue = (db: Database, threadId: ThreadId): boolean =>
  listQueuedTurnsByThread(db, threadId).length > 0 &&
  readThreadById(db, threadId)?.status.kind !== "error";

/** Drops what agents and Scuttle queued for a worker. The user's own messages stay. */
export const dropQueuedMessages = (db: Database, threadId: ThreadId): boolean =>
  cancelAutomatedQueuedTurns(db, threadId) > 0;

export type WorkerDelivery = { readonly delegation: AgentDelegation } & (
  | { readonly delivery: "queued"; readonly queuedTurnId: QueuedTurn["id"] }
  | { readonly delivery: "started"; readonly turnId: TurnId }
);

/** Sends an agent's message to a worker: its next turn if it is busy, a new turn if it is not. */
export const makeWorkerDelivery = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threads: Pick<
    ThreadService.ThreadService["Service"],
    "dispatchTurn" | "promoteQueuedTurn"
  >;
  readonly slots: Pick<WorkerSlots, "requireFree">;
}) => {
  const { db, eventBus, threads, slots } = deps;

  const reopen = (delegation: AgentDelegation): AgentDelegation => {
    const reopened = reopenDelegationRow(db, delegation);
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: reopened });
    return reopened;
  };

  // Messages held since a failed turn or a restart go first, so the worker reads them in order.
  const startHeldMessages = Effect.fn("AgentService.startHeldMessages")(function* (
    threadId: ThreadId,
  ) {
    const [held] = listQueuedTurnsByThread(db, threadId);
    if (held && !hasRunningTurnOnThread(db, threadId))
      yield* threads.promoteQueuedTurn(threadId, held.id);
  });

  const send = Effect.fn("AgentService.sendToWorker")(function* (
    threadId: ThreadId,
    prompt: string,
  ) {
    yield* startHeldMessages(threadId);
    // The message runs on the model that passed the Antigravity check, even if it waits.
    const modelSelection = readThreadById(db, threadId)?.modelSelection;
    return yield* threads.dispatchTurn(
      threadId,
      { prompt, mode: "queue", ...(modelSelection ? { modelSelection } : {}) },
      { origin: "agent" },
    );
  });

  return Effect.fn("AgentService.deliverToWorker")(function* (
    delegation: AgentDelegation,
    prompt: string,
  ) {
    const reopens = isReopenable(delegation) || delegation.status === "canceled";
    // A held worker gave up its slot when it finished, and this message starts it again.
    if (reopens || isHeld(db, delegation.id)) yield* slots.requireFree(delegation.parentThreadId);
    const reopened = reopens ? reopen(delegation) : delegation;

    const outcome = yield* send(delegation.childThreadId, prompt).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (!reopens) return;
          updateDelegationRow(db, delegation);
          eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
        }),
      ),
      Effect.mapError(
        (error) => new AgentServiceError({ reason: "rejected", detail: error.message }),
      ),
    );

    // The worker can settle while its message is on the way, and the message is still to come.
    const latest = readDelegationByDelegationId(db, delegation.id) ?? reopened;
    const settledMeanwhile =
      isReopenable(latest) && continuesWithQueue(db, delegation.childThreadId);
    const current = settledMeanwhile ? reopen(latest) : latest;

    return (
      outcome.kind === "queued"
        ? { delegation: current, delivery: "queued", queuedTurnId: outcome.queuedTurn.id }
        : { delegation: current, delivery: "started", turnId: outcome.turn.id }
    ) satisfies WorkerDelivery;
  });
};

export type DeliverToWorker = ReturnType<typeof makeWorkerDelivery>;
