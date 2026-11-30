import type { ProviderConfig, SendTurnResult, Thread } from "@scuttle/contracts";
import type { ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import {
  isStartingQueuedTurn,
  promoteQueuedTurnOnThread,
  type StartSteeringTurn,
  startQueuedTurnNow,
} from "./threadQueueDispatch.ts";
import { readQueuedTurnById } from "./threadQueueStore.ts";
import { ThreadServiceError } from "./threadServiceTypes.ts";
import type { TurnRunnerDeps } from "./turnRunner.ts";

export const makePromoteQueuedTurn = (deps: {
  readonly runnerDeps: TurnRunnerDeps;
  readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
  readonly requireEnabledProvider: (
    providerId: ProviderId,
  ) => Effect.Effect<ProviderConfig, ThreadServiceError>;
  readonly prepareThread: (thread: Thread) => Effect.Effect<Thread, string>;
  readonly steeringTurnStarter: (
    thread: Thread,
    providerConfig: ProviderConfig,
  ) => StartSteeringTurn;
}) =>
  Effect.fn("ThreadService.promoteQueuedTurn")(function* (
    threadId: ThreadId,
    queuedId: string,
  ): Effect.fn.Return<SendTurnResult, ThreadServiceError> {
    const { runnerDeps, requireThread, requireEnabledProvider, steeringTurnStarter } = deps;
    const { db, activeRuns } = runnerDeps;
    const isBusy = () => activeRuns.has(threadId) || isStartingQueuedTurn(runnerDeps, threadId);
    const thread = yield* requireThread(threadId);
    const steerConfig = activeRuns.has(threadId)
      ? yield* requireEnabledProvider(thread.modelSelection.providerId)
      : null;
    const promoted = promoteQueuedTurnOnThread({
      ...runnerDeps,
      thread,
      queuedId,
      startSteeringTurn: steerConfig ? steeringTurnStarter(thread, steerConfig) : null,
    });
    if ("error" in promoted) return yield* new ThreadServiceError({ detail: promoted.error });
    if (promoted.kind === "steered" || isBusy()) return promoted;

    // No run will settle to drain the queue, so Send next has to start the message itself.
    const providerConfig = yield* requireEnabledProvider(
      (promoted.queuedTurn.modelSelection ?? thread.modelSelection).providerId,
    );
    const prepared = yield* deps
      .prepareThread(yield* requireThread(threadId))
      .pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
    // Read and claimed with no await between, so a run that started meanwhile leaves it queued.
    const item = readQueuedTurnById(db, threadId, queuedId);
    if (!item) {
      return yield* new ThreadServiceError({ detail: `Queued turn "${queuedId}" was not found.` });
    }
    if (isBusy()) return { kind: "queued", queuedTurn: item };
    const startTurn = steeringTurnStarter(prepared, providerConfig);
    return { kind: "started", turn: startQueuedTurnNow(runnerDeps, item, startTurn) };
  });
