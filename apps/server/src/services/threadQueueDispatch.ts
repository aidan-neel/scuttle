import { readPendingMoveRequestId } from "./environment/pendingEnvironmentMoveStore.ts";
import { requeuePrivateAnswer } from "./agentMessageRecovery.ts";
import { afterMovePrefix, nextRoutedTurn, prepareContinuation } from "./agentMessageSteer.ts";
import { readRouting } from "./turnRouting.ts";
import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  EditQueuedTurnInput,
  ModelSelection,
  ProviderConfig,
  QueuedTurn,
  SendTurnInput,
  TurnRouting,
  SendTurnMode,
  SendTurnResult,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnOrigin,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { ABORTED_RUN_WAIT_MS } from "../providers/processTermination.ts";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import type * as EventBus from "./EventBus.ts";
import type * as ProviderService from "./ProviderService.ts";
import {
  cancelQueuedTurnRow,
  claimQueuedTurn,
  editQueuedTurnRow,
  enqueueTurn,
  listQueuedTurnsByThread,
  moveQueuedTurnToFront,
  readQueuedTurnById,
} from "./threadQueueStore.ts";
import { RunPausedError } from "./governance/runGovernor.ts";
import { hasOpenQuestion, queueOwedAnswers } from "./openQuestions.ts";
import { dismissPendingApprovalsForThread } from "./threadApprovals.ts";
import { hasPendingThreadLocation } from "./threadLocationUpdate.ts";
import { interruptThreadRun } from "./threadRewind.ts";
import { ThreadServiceError } from "./threadServiceTypes.ts";
import { hasPendingEnvironmentMove, readThreadById } from "./threadStore.ts";
import { isAutomatedOrigin } from "./turnQueries.ts";
import type { TurnMessageInput } from "./turnRunInput.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";

export type DispatchInput = SendTurnInput & { readonly routing?: TurnRouting };
type SteeringTurnInput = TurnMessageInput & { readonly origin?: TurnOrigin };

/** Stops the run a new turn replaces. Resolves once that run has ended. */
export type SupersedeRun = () => Promise<void>;

/** Takes the message off the queue, as part of the transaction that starts its turn. */
export type ClaimQueuedTurn = () => void;

export type StartSteeringTurn = (
  turnInput: SteeringTurnInput,
  supersede: SupersedeRun,
  claim?: ClaimQueuedTurn,
) => ThreadTurn;

export const preservePrivateAnswer =
  (
    db: Database,
    eventBus: EventBus.EventBus["Service"],
    activeRuns: ReadonlyMap<string, ActiveRun>,
    threadId: ThreadId,
    start: StartSteeringTurn,
  ): StartSteeringTurn =>
  (input, supersede, claim) => {
    const active = activeRuns.get(threadId);
    if (active?.origin !== "agent" || (input.origin ?? "user") !== "user" || input.routing)
      return start(input, supersede, claim);
    let requeued = false;
    const turn = start(input, supersede, () => {
      claim?.();
      requeued = !!requeuePrivateAnswer(db, active.turnId);
    });
    if (requeued) publishQueue(db, eventBus, threadId);
    return turn;
  };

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
    const timer = setTimeout(resolve, ABORTED_RUN_WAIT_MS);
    void active.donePromise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
};

// A wakeup or a bot's turn often ends by reporting the workers it just started, so a message that
// leaves the choice to Scuttle waits for it. An explicit steer or queue always wins.
const midRunMode = (
  db: Database,
  activeRuns: ReadonlyMap<string, ActiveRun>,
  threadId: ThreadId,
  turnInput: SendTurnInput,
): SendTurnMode => {
  if (turnInput.mode === "steer" || turnInput.mode === "queue") return turnInput.mode;
  const active = activeRuns.get(threadId);
  const reporting = active?.origin === "system" && active.settling !== true;
  if (reporting) return "queue";
  if (turnInput.mode !== undefined) return turnInput.mode;
  return readAgentByPrimaryThreadId(db, threadId) === null ? "steer" : "queue";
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
  midRunMode(run.db, run.activeRuns, threadId, turnInput) !== "queue" &&
  run.activeRuns.has(threadId) &&
  hasPendingThreadLocation(run.db, threadId)
    ? supersedeActiveRun(run.activeRuns, run.pendingApprovals, threadId)
    : Promise.resolve();

export const publishQueue = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
) =>
  eventBus.publishSync({
    kind: "queue.updated",
    threadId,
    queuedTurns: listQueuedTurnsByThread(db, threadId),
  });

/** A message the user writes past a question closes it. Answers they already gave are sent too. */
export const closeQuestionsForMessage = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly threadId: ThreadId;
}): void => {
  const { db, eventBus, threadId } = input;
  dismissPendingApprovalsForThread(db, eventBus, input.pendingApprovals, threadId);
  if (queueOwedAnswers(db, threadId)) publishQueue(db, eventBus, threadId);
};

/** Holds a message on the thread's queue until the thread is free to run it. */
export const queueTurn = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threadId: ThreadId;
  readonly turnInput: DispatchInput;
  readonly origin: TurnOrigin;
}): SendTurnResult => {
  const { db, turnInput, origin } = input;
  const move =
    turnInput.routing?.kind === "agentMessage" && hasPendingEnvironmentMove(db, input.threadId)
      ? readPendingMoveRequestId(db, input.threadId)
      : null;
  const queuedTurn = enqueueTurn(db, {
    ...(move ? { id: afterMovePrefix(move) + crypto.randomUUID() } : {}),
    threadId: input.threadId,
    prompt: turnInput.prompt,
    ...omitUndefined({
      routing: turnInput.routing,
      attachments: turnInput.attachments,
      promptChips: turnInput.promptChips,
      modelSelection: turnInput.modelSelection,
      runtimeMode: turnInput.runtimeMode,
      interactionMode: turnInput.interactionMode,
    }),
    ...(origin === "user" ? {} : { origin }),
  });
  publishQueue(db, input.eventBus, input.threadId);
  return { kind: "queued", queuedTurn };
};

/** Puts a turn that failed back at the front of the queue so it runs before anything sent since. */
export const queueRetryFirst = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threadId: ThreadId;
  readonly turn: ThreadTurn;
}): void => {
  const { db, threadId, turn } = input;
  const queued = enqueueTurn(db, {
    threadId,
    prompt: turn.userMessage,
    ...omitUndefined({
      routing: readRouting(db, "turns", turn.id),
      attachments: turn.attachments,
      promptChips: turn.promptChips,
      origin: turn.origin,
    }),
  });
  moveQueuedTurnToFront(db, threadId, queued.id);
  publishQueue(db, input.eventBus, threadId);
};

/** Queues a person's turn while a session rollover runs, or waits it out for an automated one. */
export const deferDuringRollover = async (
  rolling: Promise<void> | undefined,
  input: Parameters<typeof queueTurn>[0],
): Promise<SendTurnResult | undefined> => {
  if (!rolling) return undefined;
  if (!isAutomatedOrigin(input.origin)) return queueTurn(input);
  await rolling;
  return undefined;
};

export const dispatchMidRunTurn = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly existing: Thread;
  readonly turnInput: DispatchInput;
  readonly origin: TurnOrigin;
  readonly startSteeringTurn: StartSteeringTurn;
}): { readonly error?: string; readonly result?: SendTurnResult } => {
  const { db, eventBus, existing, turnInput, origin } = input;
  if (isAutomatedOrigin(origin)) {
    return {
      error: "This thread already has a turn running. Stop it before sending another message.",
    };
  }
  if (turnInput.routing?.kind === "agentMessage") {
    const thread = readThreadById(db, existing.id);
    const active = input.activeRuns.get(existing.id);
    const resume = thread && prepareContinuation(db, thread, active);
    if (resume) {
      try {
        const turn = input.startSteeringTurn(
          { ...turnInput, origin },
          () => supersedeActiveRun(input.activeRuns, input.pendingApprovals, existing.id),
          resume,
        );
        publishQueue(db, eventBus, existing.id);
        return { result: { kind: "steered", turn } };
      } catch (error) {
        // Once launch committed, a notification failure must never enqueue a second copy.
        if (
          input.activeRuns.get(existing.id) !== active ||
          db.query("SELECT 1 FROM queued_turns WHERE id=?").get("resume:" + active?.turnId)
        )
          throw error;
      }
    }
    return { result: queueTurn({ db, eventBus, threadId: existing.id, turnInput, origin }) };
  }
  const mode = midRunMode(db, input.activeRuns, existing.id, turnInput);
  if (mode !== "queue" && hasPendingThreadLocation(db, existing.id)) {
    return {
      error:
        "The running turn is still stopping before the new runtime applies. Send the message again in a moment.",
    };
  }

  if (mode === "queue") {
    return { result: queueTurn({ db, eventBus, threadId: existing.id, turnInput, origin }) };
  }

  if (origin === "user") closeQuestionsForMessage({ ...input, threadId: existing.id });
  const turn = input.startSteeringTurn(turnInput, () =>
    supersedeActiveRun(input.activeRuns, input.pendingApprovals, existing.id),
  );
  return { result: { kind: "steered", turn } };
};

const queuedTurnInput = (db: Database, item: QueuedTurn): SteeringTurnInput => ({
  prompt: item.prompt,
  ...omitUndefined({
    routing: readRouting(db, "queued_turns", item.id),
    attachments: item.attachments,
    promptChips: item.promptChips,
    modelSelection: item.modelSelection,
    runtimeMode: item.runtimeMode,
    interactionMode: item.interactionMode,
    origin: item.origin,
  }),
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
  const item = readQueuedTurnById(db, thread.id, queuedId);
  if (!item) return { error: `Queued turn "${queuedId}" was not found.` };

  const selection = item.modelSelection ?? thread.modelSelection;
  if (
    startSteeringTurn !== null &&
    input.activeRuns.has(thread.id) &&
    sameProviderModel(selection, thread.modelSelection) &&
    !hasPendingThreadLocation(db, thread.id)
  ) {
    const turn = startSteeringTurn(
      queuedTurnInput(db, item),
      () => supersedeActiveRun(input.activeRuns, input.pendingApprovals, thread.id),
      () => claimQueuedTurn(db, thread.id, queuedId),
    );
    publishQueue(db, eventBus, thread.id);
    return { kind: "steered", turn };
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

const errorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const turnStartError = (error: unknown) =>
  new ThreadServiceError({ detail: `Could not start the turn: ${errorDetail(error)}` });

export const startingTurn = <A>(start: () => A): Effect.Effect<A, ThreadServiceError> =>
  Effect.try({ try: start, catch: turnStartError });

export type QueueDrainOutcome =
  | { readonly kind: "started"; readonly turn: ThreadTurn }
  | { readonly kind: "idle" }
  | { readonly kind: "blocked"; readonly detail: string };

const fromUser = (item: QueuedTurn) => (item.origin ?? "user") === "user";

/** The user's queued messages wait for their answer to an open question. Other turns do not. */
const nextQueuedTurn = (db: Database, threadId: ThreadId): QueuedTurn | undefined => {
  const queue = listQueuedTurnsByThread(db, threadId);
  return hasOpenQuestion(db, threadId)
    ? queue.find(
        (item) =>
          !fromUser(item) &&
          !item.id.startsWith("resume:") &&
          !readRouting(db, "queued_turns", item.id),
      )
    : nextRoutedTurn(db, queue);
};

/**
 * Starts the next queued message, or only the one named by `queuedId`. A message leaves the queue
 * only once its turn has started.
 */
export const drainNextQueuedTurn = async (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly providers: Pick<ProviderService.ProviderService["Service"], "getConfig">;
  readonly threadId: ThreadId;
  readonly queuedId?: string | undefined;
  readonly isClosed: () => boolean;
  readonly prepareThread?: (thread: Thread) => Promise<Thread>;
  readonly startTurn: (
    existing: Thread,
    turnInput: SteeringTurnInput,
    providerConfig: ProviderConfig,
    claim: ClaimQueuedTurn,
  ) => ThreadTurn;
}): Promise<QueueDrainOutcome> => {
  const { db, eventBus, activeRuns, threadId, queuedId } = input;
  const cannotStart = () => input.isClosed() || activeRuns.has(threadId);
  const block = (detail: string): QueueDrainOutcome => {
    input.updateThreadStatus(threadId, { kind: "error", message: detail });
    return { kind: "blocked", detail };
  };

  while (!cannotStart()) {
    const next =
      queuedId === undefined
        ? nextQueuedTurn(db, threadId)
        : readQueuedTurnById(db, threadId, queuedId);
    if (!next) break;
    const thread = readThreadById(db, threadId);
    if (!thread) break;
    const providerId = next.modelSelection?.providerId ?? thread.modelSelection.providerId;
    const config = await Effect.runPromise(
      input.providers.getConfig(providerId).pipe(Effect.result),
    );
    if (cannotStart()) break;
    if (!readQueuedTurnById(db, threadId, next.id)) continue;
    if (config._tag === "Failure") return block(config.failure.message);
    const providerConfig = config.success;
    if (!providerConfig.enabled)
      return block(`Provider "${providerConfig.name}" is disabled. Enable it in Settings.`);

    const prepared = await (input.prepareThread?.(thread) ?? Promise.resolve(thread)).then(
      (ready) => ({ kind: "ready", thread: ready }) as const,
      (error: unknown) => ({ kind: "failed", detail: errorDetail(error) }) as const,
    );
    if (cannotStart()) break;
    const item = readQueuedTurnById(db, threadId, next.id);
    if (!item) continue;
    if (!queuedId && item.id.startsWith("resume:") && nextQueuedTurn(db, threadId)?.id !== item.id)
      continue;
    if (prepared.kind === "failed") return block(`Could not switch runtime: ${prepared.detail}`);

    try {
      const turn = input.startTurn(prepared.thread, queuedTurnInput(db, item), providerConfig, () =>
        claimQueuedTurn(db, threadId, item.id),
      );
      if (fromUser(item)) closeQuestionsForMessage(input);
      publishQueue(db, eventBus, threadId);
      return { kind: "started", turn };
    } catch (error) {
      if (error instanceof RunPausedError) return { kind: "blocked", detail: error.message };
      return block(`Could not start the queued message: ${errorDetail(error)}`);
    }
  }
  return { kind: "idle" };
};

export const keepQueued = (threadId: ThreadId) => (error: unknown) =>
  Effect.runFork(
    Effect.logWarning(
      `Kept the queued message on thread ${threadId}. ${turnStartError(error).detail}`,
    ),
  );
