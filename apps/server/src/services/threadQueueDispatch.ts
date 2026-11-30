import type { Database } from "bun:sqlite";
import type {
  EditQueuedTurnInput,
  ModelSelection,
  ProviderConfig,
  QueuedTurn,
  SendTurnInput,
  SendTurnResult,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnOrigin,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { FORCE_KILL_GRACE_MS } from "../providers/processTermination.ts";
import type * as EventBus from "./EventBus.ts";
import type * as ProviderService from "./ProviderService.ts";
import {
  cancelQueuedTurnRow,
  editQueuedTurnRow,
  enqueueTurn,
  listQueuedTurnsByThread,
  markQueuedTurnPromoted,
  moveQueuedTurnToFront,
  popNextQueuedTurn,
  readQueuedTurnById,
  requeueTurnAtFront,
} from "./threadQueueStore.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";
import { interruptThreadRun } from "./threadRewind.ts";
import { readThreadById } from "./threadStore.ts";
import { isAutomatedOrigin } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver, TurnRunnerDeps } from "./turnRunner.ts";

const SUPERSEDED_RUN_WAIT_MS = FORCE_KILL_GRACE_MS + 1_000;

export type SteeringTurnInput = Pick<
  SendTurnInput,
  "prompt" | "attachments" | "modelSelection" | "runtimeMode" | "interactionMode"
> & { readonly origin?: TurnOrigin };

export type StartSteeringTurn = (
  turnInput: SteeringTurnInput,
  waitBeforeStart: Promise<void>,
) => ThreadTurn;

const sameProviderModel = (a: ModelSelection, b: ModelSelection): boolean =>
  a.providerId === b.providerId && a.model === b.model;

export const supersedeActiveRun = (
  activeRuns: ReadonlyMap<string, ActiveRun>,
  pendingApprovals: Map<string, PendingApprovalResolver>,
  threadId: ThreadId,
): Promise<void> => {
  const active = activeRuns.get(threadId);
  if (!active) return Promise.resolve();
  active.superseded = true;
  interruptThreadRun(activeRuns, pendingApprovals, threadId, active.turnId);
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, SUPERSEDED_RUN_WAIT_MS);
    void active.donePromise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
};

export const stopRunForPendingLocation = (
  run: {
    readonly db: Database;
    readonly activeRuns: ReadonlyMap<string, ActiveRun>;
    readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  },
  threadId: ThreadId,
  turnInput: SendTurnInput,
  origin: TurnOrigin,
): Promise<void> =>
  !isAutomatedOrigin(origin) &&
  (turnInput.mode ?? "steer") !== "queue" &&
  run.activeRuns.has(threadId) &&
  hasPendingThreadLocation(run.db, threadId)
    ? supersedeActiveRun(run.activeRuns, run.pendingApprovals, threadId)
    : Promise.resolve();

const publishQueue = (db: Database, eventBus: EventBus.EventBus["Service"], threadId: ThreadId) =>
  eventBus.publishSync({
    kind: "queue.updated",
    threadId,
    queuedTurns: listQueuedTurnsByThread(db, threadId),
  });

export const dispatchMidRunTurn = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly existing: Thread;
  readonly turnInput: SendTurnInput;
  readonly origin: TurnOrigin;
  readonly startSteeringTurn: StartSteeringTurn;
}): { readonly error?: string; readonly result?: SendTurnResult } => {
  const { db, eventBus, existing, turnInput, origin } = input;
  if (isAutomatedOrigin(origin)) {
    return {
      error: "This thread already has a turn running. Stop it before sending another message.",
    };
  }
  const mode = turnInput.mode ?? "steer";
  if (mode !== "queue" && hasPendingThreadLocation(db, existing.id)) {
    return {
      error:
        "The running turn is still stopping before the new runtime applies. Send the message again in a moment.",
    };
  }

  if (mode === "queue") {
    const queuedTurn = enqueueTurn(db, {
      threadId: existing.id,
      prompt: turnInput.prompt,
      ...(turnInput.attachments ? { attachments: turnInput.attachments } : {}),
      ...(turnInput.modelSelection ? { modelSelection: turnInput.modelSelection } : {}),
      ...(turnInput.runtimeMode ? { runtimeMode: turnInput.runtimeMode } : {}),
      ...(turnInput.interactionMode ? { interactionMode: turnInput.interactionMode } : {}),
      ...(origin === "user" ? {} : { origin }),
    });
    publishQueue(db, eventBus, existing.id);
    return { result: { kind: "queued", queuedTurn } };
  }

  const waitBeforeStart = supersedeActiveRun(input.activeRuns, input.pendingApprovals, existing.id);
  return { result: { kind: "steered", turn: input.startSteeringTurn(turnInput, waitBeforeStart) } };
};

export const startQueuedTurnNow = (
  run: {
    readonly db: Database;
    readonly eventBus: EventBus.EventBus["Service"];
    readonly activeRuns: ReadonlyMap<string, ActiveRun>;
    readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  },
  item: QueuedTurn,
  startTurn: StartSteeringTurn,
): ThreadTurn => {
  markQueuedTurnPromoted(run.db, item.threadId, item.id);
  publishQueue(run.db, run.eventBus, item.threadId);
  const waitBeforeStart = supersedeActiveRun(run.activeRuns, run.pendingApprovals, item.threadId);
  return startTurn(
    {
      prompt: item.prompt,
      ...(item.attachments ? { attachments: item.attachments } : {}),
      ...(item.modelSelection ? { modelSelection: item.modelSelection } : {}),
      ...(item.runtimeMode ? { runtimeMode: item.runtimeMode } : {}),
      ...(item.interactionMode ? { interactionMode: item.interactionMode } : {}),
      ...(item.origin ? { origin: item.origin } : {}),
    },
    waitBeforeStart,
  );
};

export const promoteQueuedTurnOnThread = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly thread: Thread;
  readonly queuedId: string;
  readonly startSteeringTurn: StartSteeringTurn | null;
}):
  | { readonly error: string }
  | { readonly kind: "steered"; readonly turn: ThreadTurn }
  | { readonly kind: "queued"; readonly queuedTurn: QueuedTurn } => {
  const { db, eventBus, thread, queuedId, startSteeringTurn } = input;
  const item = readQueuedTurnById(db, thread.id, queuedId);
  if (!item) return { error: `Queued turn "${queuedId}" was not found.` };

  const selection = item.modelSelection ?? thread.modelSelection;
  if (
    startSteeringTurn !== null &&
    input.activeRuns.has(thread.id) &&
    sameProviderModel(selection, thread.modelSelection) &&
    !hasPendingThreadLocation(db, thread.id)
  ) {
    return { kind: "steered", turn: startQueuedTurnNow(input, item, startSteeringTurn) };
  }

  const moved = moveQueuedTurnToFront(db, thread.id, queuedId) ?? item;
  publishQueue(db, eventBus, thread.id);
  return { kind: "queued", queuedTurn: moved };
};

export const editQueuedTurnOnThread = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
  queuedId: string,
  input: EditQueuedTurnInput,
): QueuedTurn | null => {
  const updated = editQueuedTurnRow(db, threadId, queuedId, input);
  if (!updated) return null;
  publishQueue(db, eventBus, threadId);
  return updated;
};

export const cancelQueuedTurnOnThread = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
  queuedId: string,
): boolean => {
  if (!cancelQueuedTurnRow(db, threadId, queuedId)) return false;
  publishQueue(db, eventBus, threadId);
  return true;
};

const startingByRunner = new WeakMap<TurnRunnerDeps, Set<ThreadId>>();

/** True while the queue holds a message it has taken but not yet started. */
export const isStartingQueuedTurn = (runnerDeps: TurnRunnerDeps, threadId: ThreadId): boolean =>
  startingByRunner.get(runnerDeps)?.has(threadId) === true;

export const drainNextQueuedTurn = async (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly runnerDeps: TurnRunnerDeps;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly providers: ProviderService.ProviderService["Service"];
  readonly threadId: ThreadId;
  readonly isClosed: () => boolean;
  readonly prepareThread?: (thread: Thread) => Promise<Thread>;
  readonly startTurn: (existing: Thread, next: QueuedTurn, providerConfig: ProviderConfig) => void;
}): Promise<void> => {
  const { db, eventBus, runnerDeps, updateThreadStatus, providers, threadId, isClosed } = input;
  if (isClosed() || runnerDeps.activeRuns.has(threadId)) return;
  if (!readThreadById(db, threadId)) return;
  const next = popNextQueuedTurn(db, threadId);
  if (!next) return;

  publishQueue(db, eventBus, threadId);

  const latestThread = readThreadById(db, threadId);
  if (!latestThread) return;
  const keepQueued = (message: string) => {
    requeueTurnAtFront(db, threadId, next.id);
    publishQueue(db, eventBus, threadId);
    updateThreadStatus(threadId, { kind: "error", message });
  };
  const starting = startingByRunner.get(runnerDeps) ?? new Set<ThreadId>();
  startingByRunner.set(runnerDeps, starting.add(threadId));
  try {
    const providerId = next.modelSelection?.providerId ?? latestThread.modelSelection.providerId;
    const providerConfig = await Effect.runPromise(
      providers.getConfig(providerId).pipe(Effect.result),
    );
    if (isClosed() || runnerDeps.activeRuns.has(threadId) || !readThreadById(db, threadId)) return;
    if (providerConfig._tag === "Failure") {
      keepQueued(providerConfig.failure.message);
      return;
    }
    if (!providerConfig.success.enabled) {
      keepQueued(`Provider "${providerConfig.success.name}" is disabled. Enable it in Settings.`);
      return;
    }
    const prepared = input.prepareThread
      ? await input.prepareThread(latestThread).catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          keepQueued(`Could not switch runtime: ${detail}`);
          return null;
        })
      : latestThread;
    if (!prepared || isClosed() || runnerDeps.activeRuns.has(threadId)) return;
    input.startTurn(prepared, next, providerConfig.success);
  } finally {
    starting.delete(threadId);
  }
};
