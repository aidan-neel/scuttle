import type { Database } from "bun:sqlite";
import type {
  EditQueuedTurnInput,
  ProviderConfig,
  SendTurnResult,
  Thread,
  TurnOrigin,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import {
  cancelQueuedTurnOnThread,
  editQueuedTurnOnThread,
  promoteQueuedTurnOnThread,
  type QueueDrainOutcome,
  startingTurn,
  type StartSteeringTurn,
  supersedeActiveRun,
  turnStartError,
} from "./threadQueueDispatch.ts";
import { liveSteer } from "./liveSteering.ts";
import { listQueuedTurnsByThread, readQueuedTurnById } from "./threadQueueStore.ts";
import { ThreadServiceError } from "./threadServiceTypes.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";

const notFound = (queuedId: string) =>
  new ThreadServiceError({ detail: `Queued turn "${queuedId}" was not found.` });

export const makeThreadQueueOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
  readonly requireEnabledProvider: (
    providerId: Thread["modelSelection"]["providerId"],
  ) => Effect.Effect<ProviderConfig, ThreadServiceError>;
  readonly steeringTurnStarter: (
    existing: Thread,
    providerConfig: ProviderConfig,
  ) => StartSteeringTurn;
  readonly drainQueue: (threadId: ThreadId, queuedId?: string) => Promise<QueueDrainOutcome>;
  readonly isDrainingQueue: (threadId: ThreadId) => boolean;
}) => {
  const { db, eventBus, activeRuns, pendingApprovals, requireThread } = deps;

  const listQueuedTurns = Effect.fn("ThreadService.listQueuedTurns")(function* (
    threadId: ThreadId,
  ) {
    yield* requireThread(threadId);
    return listQueuedTurnsByThread(db, threadId);
  });

  const editQueuedTurn = Effect.fn("ThreadService.editQueuedTurn")(function* (
    threadId: ThreadId,
    queuedId: string,
    input: EditQueuedTurnInput,
  ) {
    yield* requireThread(threadId);
    const updated = editQueuedTurnOnThread(db, eventBus, threadId, queuedId, input);
    if (!updated) return yield* notFound(queuedId);
    return updated;
  });

  const cancelQueuedTurn = Effect.fn("ThreadService.cancelQueuedTurn")(function* (
    threadId: ThreadId,
    queuedId: string,
  ) {
    yield* requireThread(threadId);
    if (!cancelQueuedTurnOnThread(db, eventBus, threadId, queuedId))
      return yield* notFound(queuedId);
  });

  const promoteQueuedTurn = Effect.fn("ThreadService.promoteQueuedTurn")(function* (
    threadId: ThreadId,
    queuedId: string,
  ) {
    const thread = yield* requireThread(threadId);
    const providerConfig = activeRuns.has(threadId)
      ? yield* deps.requireEnabledProvider(thread.modelSelection.providerId)
      : null;
    const item = readQueuedTurnById(db, threadId, queuedId);
    if (item && providerConfig) {
      const steer = liveSteer(deps, thread, item, item.origin ?? "user", queuedId);
      const turn = steer ? yield* steer : undefined;
      if (turn) {
        return { kind: "steered" as const, turn };
      }
    }
    const promoted = yield* startingTurn(() =>
      promoteQueuedTurnOnThread({
        db,
        eventBus,
        activeRuns,
        pendingApprovals,
        thread,
        queuedId,
        startSteeringTurn: providerConfig ? deps.steeringTurnStarter(thread, providerConfig) : null,
      }),
    );
    if ("error" in promoted) return yield* new ThreadServiceError({ detail: promoted.error });
    if (promoted.kind === "steered" || activeRuns.has(threadId)) return promoted;
    // The message that is already starting goes first, and this one is next.
    if (deps.isDrainingQueue(threadId)) return promoted;
    const drained = yield* Effect.tryPromise({
      try: () => deps.drainQueue(threadId, queuedId),
      catch: turnStartError,
    });
    switch (drained.kind) {
      case "started":
        return drained satisfies SendTurnResult;
      case "blocked":
        return yield* new ThreadServiceError({ detail: drained.detail });
      case "idle":
        if (!readQueuedTurnById(db, threadId, queuedId)) return yield* notFound(queuedId);
        return promoted;
    }
  });

  const steerRun = Effect.fn("ThreadService.steerRun")(function* (
    threadId: ThreadId,
    input: { readonly prompt: string; readonly origin: TurnOrigin },
  ) {
    const thread = yield* requireThread(threadId);
    if (!activeRuns.has(threadId))
      return yield* new ThreadServiceError({ detail: "This thread has no running turn to steer." });
    const providerConfig = yield* deps.requireEnabledProvider(thread.modelSelection.providerId);
    const steer = liveSteer(deps, thread, input, input.origin);
    const live = steer ? yield* steer : undefined;
    if (live) return live;
    let stopped = Promise.resolve();
    const turn = yield* startingTurn(() =>
      deps.steeringTurnStarter(thread, providerConfig)(input, () => {
        stopped = supersedeActiveRun(activeRuns, pendingApprovals, threadId);
        return stopped;
      }),
    );
    // The stopped run records its cost as it settles, so a status read after the steer counts it.
    yield* Effect.promise(() => stopped);
    return turn;
  });

  return { listQueuedTurns, editQueuedTurn, cancelQueuedTurn, promoteQueuedTurn, steerRun };
};
