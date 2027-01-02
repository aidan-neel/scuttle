import { pendingContinuation } from "./agentMessageSteer.ts";
import { readWorktreeStart } from "./agent/workerWorktreeStore.ts";
import { readActiveDelegationByChildThread } from "./agent/agentWorkStore.ts";
import type { Database } from "bun:sqlite";
import type {
  ProviderConfig,
  SendTurnInput,
  SendTurnResult,
  Thread,
  TurnOrigin,
  TurnRouting,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import { prepareThreadForTurn } from "./threadLocationUpdate.ts";
import { liveSteer } from "./liveSteering.ts";
import { hasOpenQuestion } from "./openQuestions.ts";
import {
  closeQuestionsForMessage,
  preservePrivateAnswer,
  dispatchMidRunTurn,
  midRunMode,
  deferDuringRollover as deferQueued,
  queueTurn,
  startingTurn,
  type DispatchInput,
  type StartSteeringTurn,
  stopRunForPendingLocation,
} from "./threadQueueDispatch.ts";
import { ThreadServiceError, type TurnState } from "./threadServiceTypes.ts";
import { hasPendingEnvironmentMove, readThreadById } from "./threadStore.ts";
import type { ThreadTurnBoundary } from "./threadTurnBoundary.ts";
import { startPreparedTurn } from "./threadTurnDispatch.ts";
import { type TurnLaunchConfig, turnLaunchConfig } from "./turnLaunchConfig.ts";
import { isAutomatedOrigin } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver, TurnRunnerDeps } from "./turnRunner.ts";

export const makeThreadTurnSend = (
  deps: {
    readonly db: Database;
    readonly eventBus: EventBus.EventBus["Service"];
    readonly activeRuns: ReadonlyMap<string, ActiveRun>;
    readonly pendingApprovals: Map<string, PendingApprovalResolver>;
    readonly runnerDeps: TurnRunnerDeps;
    readonly locationDeps: Parameters<typeof prepareThreadForTurn>[0];
    readonly apiBaseUrl: () => string;
    readonly rolloverInProgress: (threadId: ThreadId) => Promise<void> | undefined;
    readonly boundary: ThreadTurnBoundary;
    readonly requireThread: (threadId: ThreadId) => Effect.Effect<Thread, ThreadServiceError>;
    readonly requireEnabledProvider: (
      providerId: Thread["modelSelection"]["providerId"],
    ) => Effect.Effect<ProviderConfig, ThreadServiceError>;
  } & TurnLaunchConfig,
) => {
  const { db, eventBus, activeRuns, pendingApprovals, requireThread } = deps;
  const runState = { db, activeRuns, pendingApprovals };

  const steeringTurnStarter = (
    existing: Thread,
    providerConfig: ProviderConfig,
  ): StartSteeringTurn =>
    preservePrivateAnswer(db, eventBus, activeRuns, existing.id, (turnInput, supersede, claim) =>
      startPreparedTurn({
        db,
        eventBus,
        runnerDeps: deps.runnerDeps,
        existing: readThreadById(db, existing.id) ?? existing,
        turnInput,
        origin: turnInput.origin ?? "user",
        providerConfig,
        apiBaseUrl: deps.apiBaseUrl(),
        ...turnLaunchConfig(deps),
        supersede,
        claim,
      }),
    );

  // A message that asks for the queue waits for the answer. Any other one replaces it.
  const closeQuestionsFor = (threadId: ThreadId, turnInput: SendTurnInput, origin: TurnOrigin) => {
    if (origin === "user" && turnInput.mode !== "queue")
      closeQuestionsForMessage({ db, eventBus, pendingApprovals, threadId });
  };

  // A person's message queued during a rollover asks for the queue, as it does on a held thread,
  // so it still starts when the rollover was a move's handoff after a failed turn.
  const deferDuringRollover = (threadId: ThreadId, turnInput: DispatchInput, origin: TurnOrigin) =>
    Effect.promise(async () => {
      const rolling = deps.rolloverInProgress(threadId);
      const queued = await deferQueued(rolling, { db, eventBus, threadId, turnInput, origin });
      if (queued === undefined) return undefined;
      closeQuestionsFor(threadId, turnInput, origin);
      deps.boundary.requestDrain(threadId);
      return queued;
    });

  // Between two turns the thread applies a waiting machine move and starts its queue. A message sent
  // then joins the queue, and an automated turn reads as busy so its wakeup tries again later.
  const turnState = (threadId: ThreadId): TurnState => {
    if (deps.boundary.isHeld(threadId) || hasPendingEnvironmentMove(db, threadId)) return "moving";
    return activeRuns.has(threadId) ? "busy" : "free";
  };

  const startOrHold = (
    prepared: Thread,
    input: DispatchInput,
    origin: TurnOrigin,
    providerConfig: ProviderConfig,
  ): Effect.Effect<SendTurnResult, ThreadServiceError> => {
    const threadId = prepared.id;
    const held = turnState(threadId) !== "free" || !!pendingContinuation(db, threadId);
    if (held && isAutomatedOrigin(origin)) {
      return Effect.fail(
        new ThreadServiceError({
          detail: "This thread already has a turn running: a queued message or move is starting.",
        }),
      );
    }
    closeQuestionsFor(threadId, input, origin);
    if (held || ((origin === "user" || input.routing) && hasOpenQuestion(db, threadId))) {
      const queued = queueTurn({ db, eventBus, threadId, turnInput: input, origin });
      // An empty drain would hold the turn boundary against the next turn.
      if (held) deps.boundary.requestDrain(threadId);
      return Effect.succeed(queued);
    }

    const turn = startPreparedTurn({
      db,
      eventBus,
      runnerDeps: deps.runnerDeps,
      existing: prepared,
      turnInput: input,
      origin,
      providerConfig,
      apiBaseUrl: deps.apiBaseUrl(),
      ...turnLaunchConfig(deps),
    });
    return Effect.succeed({ kind: "started", turn });
  };

  const dispatchTurn = Effect.fn("ThreadService.dispatchTurn")(function* (
    threadId: ThreadId,
    message: SendTurnInput,
    options?: { readonly origin?: TurnOrigin; readonly routing?: TurnRouting },
  ) {
    const input: DispatchInput = options?.routing
      ? { ...message, routing: options.routing }
      : message;
    const existing = yield* requireThread(threadId);
    const worker = readActiveDelegationByChildThread(db, threadId);
    if (worker?.status === "queued")
      return yield* new ThreadServiceError({
        detail: "The worker is queued and will start automatically.",
      });
    if (worker && readWorktreeStart(db, worker.id)?.kind === "preparing") {
      return yield* new ThreadServiceError({
        detail: "The worker's worktree is still being prepared.",
      });
    }
    const providerConfig = yield* deps.requireEnabledProvider(
      (input.modelSelection ?? existing.modelSelection).providerId,
    );
    const origin = options?.origin ?? "user";
    const early = yield* deferDuringRollover(threadId, input, origin);
    if (early) return early;
    if (!input.routing)
      yield* Effect.promise(() => stopRunForPendingLocation(runState, threadId, input, origin));
    const prepared = activeRuns.has(threadId)
      ? existing
      : yield* prepareThreadForTurn(
          deps.locationDeps,
          readThreadById(db, threadId) ?? existing,
        ).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
    // Checked after the preparation, because a run or a rollover can start while it waits.
    const deferred = activeRuns.has(threadId)
      ? undefined
      : yield* deferDuringRollover(threadId, input, origin);
    if (deferred) return deferred;
    if (activeRuns.has(threadId)) {
      const active = activeRuns.get(threadId);
      if (active && input.routing?.kind === "agentMessage")
        deps.runnerDeps.liveActivityBuffer?.flushTurn(active.turnId);
      if (
        !input.routing &&
        !isAutomatedOrigin(origin) &&
        midRunMode(db, activeRuns, threadId, input) !== "queue"
      ) {
        const steer = liveSteer(deps, prepared, input, origin);
        const turn = steer ? yield* steer : undefined;
        if (turn) return { kind: "steered" as const, turn };
      }
      const outcome = yield* startingTurn(() =>
        dispatchMidRunTurn({
          db,
          eventBus,
          activeRuns,
          pendingApprovals,
          existing: prepared,
          turnInput: input,
          origin,
          startSteeringTurn: steeringTurnStarter(prepared, providerConfig),
        }),
      );
      if (outcome.error !== undefined || !outcome.result) {
        return yield* new ThreadServiceError({
          detail: outcome.error ?? "This thread already has a turn running.",
        });
      }
      return outcome.result;
    }
    return yield* startingTurn(() => startOrHold(prepared, input, origin, providerConfig)).pipe(
      Effect.flatten,
    );
  });

  const sendTurn = Effect.fn("ThreadService.sendTurn")(function* (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) {
    // Callers here need a turn back, so a message to a busy bot steers instead of queueing.
    const outcome = yield* dispatchTurn(
      threadId,
      { ...input, mode: input.mode ?? "steer" },
      options,
    );
    if (outcome.kind === "queued") {
      return yield* new ThreadServiceError({
        detail: `Turn queued (${outcome.queuedTurn.id}) while thread is running.`,
      });
    }
    return outcome.turn;
  });

  return { dispatchTurn, sendTurn, turnState, steeringTurnStarter };
};
