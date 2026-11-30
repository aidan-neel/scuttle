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
  moveQueuedTurnToFront,
  readQueuedTurnById,
  startQueuedTurn,
} from "./threadQueueStore.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";
import { interruptThreadRun } from "./threadRewind.ts";
import { readThreadById } from "./threadStore.ts";
import { isAutomatedOrigin } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";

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
      front: false,
    });
    publishQueue(db, eventBus, existing.id);
    return { result: { kind: "queued", queuedTurn } };
  }

  const waitBeforeStart = supersedeActiveRun(input.activeRuns, input.pendingApprovals, existing.id);
  return { result: { kind: "steered", turn: input.startSteeringTurn(turnInput, waitBeforeStart) } };
};

const queuedTurnInput = (item: QueuedTurn): SteeringTurnInput => ({
  prompt: item.prompt,
  ...(item.attachments ? { attachments: item.attachments } : {}),
  ...(item.modelSelection ? { modelSelection: item.modelSelection } : {}),
  ...(item.runtimeMode ? { runtimeMode: item.runtimeMode } : {}),
  ...(item.interactionMode ? { interactionMode: item.interactionMode } : {}),
  ...(item.origin ? { origin: item.origin } : {}),
});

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
  const missing = { error: `Queued turn "${queuedId}" was not found.` };
  const item = readQueuedTurnById(db, thread.id, queuedId);
  if (!item) return missing;

  const selection = item.modelSelection ?? thread.modelSelection;
  if (
    startSteeringTurn !== null &&
    input.activeRuns.has(thread.id) &&
    sameProviderModel(selection, thread.modelSelection) &&
    !hasPendingThreadLocation(db, thread.id)
  ) {
    const turn = startQueuedTurn(db, thread.id, queuedId, (claimed) => {
      publishQueue(db, eventBus, thread.id);
      const waitBeforeStart = supersedeActiveRun(
        input.activeRuns,
        input.pendingApprovals,
        thread.id,
      );
      return startSteeringTurn(queuedTurnInput(claimed), waitBeforeStart);
    });
    return turn ? { kind: "steered", turn } : missing;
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

export type QueueDrainOutcome =
  | { readonly kind: "started"; readonly turn: ThreadTurn }
  | { readonly kind: "idle" }
  | { readonly kind: "blocked"; readonly detail: string };

const errorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Starts the next queued message. A message leaves the queue only once its turn has started. */
export const drainNextQueuedTurn = async (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly providers: Pick<ProviderService.ProviderService["Service"], "getConfig">;
  readonly threadId: ThreadId;
  readonly isClosed: () => boolean;
  readonly prepareThread?: (thread: Thread) => Promise<Thread>;
  readonly startTurn: (
    existing: Thread,
    turnInput: SteeringTurnInput,
    providerConfig: ProviderConfig,
  ) => ThreadTurn;
}): Promise<QueueDrainOutcome> => {
  const { db, eventBus, activeRuns, threadId } = input;
  const cannotStart = () => input.isClosed() || activeRuns.has(threadId);
  const block = (detail: string): QueueDrainOutcome => {
    input.updateThreadStatus(threadId, { kind: "error", message: detail });
    return { kind: "blocked", detail };
  };

  while (!cannotStart()) {
    const thread = readThreadById(db, threadId);
    const next = listQueuedTurnsByThread(db, threadId)[0];
    if (!thread || !next) break;

    const providerId = next.modelSelection?.providerId ?? thread.modelSelection.providerId;
    const config = await Effect.runPromise(
      input.providers.getConfig(providerId).pipe(Effect.result),
    );
    if (cannotStart()) break;
    if (config._tag === "Failure") return block(config.failure.message);
    const providerConfig = config.success;
    if (!providerConfig.enabled)
      return block(`Provider "${providerConfig.name}" is disabled. Enable it in Settings.`);

    let prepared = thread;
    try {
      if (input.prepareThread) prepared = await input.prepareThread(thread);
    } catch (error) {
      return cannotStart()
        ? { kind: "idle" }
        : block(`Could not switch runtime: ${errorDetail(error)}`);
    }
    if (cannotStart()) break;

    try {
      const turn = startQueuedTurn(db, threadId, next.id, (item) => {
        publishQueue(db, eventBus, threadId);
        return input.startTurn(prepared, queuedTurnInput(item), providerConfig);
      });
      if (turn) return { kind: "started", turn };
    } catch (error) {
      publishQueue(db, eventBus, threadId);
      return block(`Could not start the queued message: ${errorDetail(error)}`);
    }
  }
  return { kind: "idle" };
};
