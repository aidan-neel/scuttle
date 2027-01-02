import { beforeMove } from "../agentMessageSteer.ts";
import type { Database } from "bun:sqlite";
import {
  environmentLabel,
  type EnvironmentBinding,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  type PendingEnvironmentMove,
  type Project,
  type QueueEnvironmentMoveInput,
  type QueueEnvironmentMoveResult,
  type Thread,
  type ThreadStatus,
} from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as EventBus from "../EventBus.ts";
import type { ThreadTurnBoundary } from "../threadTurnBoundary.ts";
import { hasPendingEnvironmentMove, readThreadById } from "../threadStore.ts";
import type { EnvironmentResolver } from "./EnvironmentDirectory.ts";
import { planEnvironmentMove } from "./environmentMovePlan.ts";
import { isLocalDirectory } from "./localFolder.ts";
import {
  type AfterPendingMove,
  decidePendingMove,
  decidePendingMoveFailure,
  mergeAfterPendingMove,
  type PendingMoveFailure,
  type PendingMoveOutcome,
} from "./pendingEnvironmentMovePlan.ts";
import {
  failPendingMoveIfCurrent,
  listPendingMoveThreads,
  readPendingMoveRequestId,
  writePendingMove,
} from "./pendingEnvironmentMoveStore.ts";
import {
  checkMovable,
  directoryMoveError,
  EnvironmentMoveError,
  expandLocalPath,
  isBusy,
} from "./threadEnvironmentMove.ts";

type MoveThread = (
  threadId: ThreadId,
  input: MoveEnvironmentInput,
  pendingRequestId: string | null,
) => Effect.Effect<MoveThreadEnvironmentResult, EnvironmentMoveError>;

const RETRY_DELAYS_MS: ReadonlyArray<number> = [2_000, 5_000, 15_000, 30_000, 60_000];

type Retry =
  | {
      readonly kind: "waiting";
      readonly attempt: number;
      readonly timer: Timer;
      readonly retryAt: number;
      readonly after: AfterPendingMove;
    }
  | { readonly kind: "due"; readonly attempt: number; readonly after: AfterPendingMove };

export interface PendingEnvironmentMoveDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly boundary: ThreadTurnBoundary;
  readonly getProject: (id: ProjectId) => Effect.Effect<Project, { readonly message: string }>;
  readonly resolveEnvironment: EnvironmentResolver;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  /** Moves an idle thread and drains its queue. */
  readonly moveNow: MoveThread;
  /** Moves a thread whose turn just ended; the turn-end caller drains the queue. */
  readonly moveAtTurnEnd: MoveThread;
  /** Applies the waiting move again and then starts the queue, as a turn end does. */
  readonly drainQueue: (threadId: ThreadId) => Promise<unknown>;
  readonly retryDelaysMs?: ReadonlyArray<number>;
}

const invalid = (error: { readonly message: string }) =>
  new EnvironmentMoveError({ reason: "invalid", detail: error.message });

const notFound = (threadId: ThreadId) =>
  new EnvironmentMoveError({ reason: "not-found", detail: `Thread "${threadId}" was not found.` });

const bindingId = (binding: EnvironmentBinding | null | undefined) => binding?.id ?? null;

const describeFailure = (cause: Cause.Cause<EnvironmentMoveError>): PendingMoveFailure => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (error === undefined) return { kind: "transient", detail: Cause.pretty(cause) };

  return error.reason === "unavailable"
    ? { kind: "transient", detail: error.detail }
    : { kind: "rejected", detail: error.detail };
};

/**
 * Queues a move to another machine behind the running turn and applies it once the turn ends,
 * before the next queued message starts. The move lives on the thread row, so every client sees
 * it and a restart still applies it. Every step runs inside the thread's turn boundary.
 */
export const makePendingEnvironmentMoves = (deps: PendingEnvironmentMoveDeps) => {
  const { db, eventBus, boundary } = deps;
  const moving = new Map<ThreadId, PendingEnvironmentMove["to"]>();
  const retries = new Map<ThreadId, Retry>();

  const isRunning = (thread: Thread) =>
    deps.activeRuns.has(thread.id) || isBusy(thread) || !!beforeMove(db, thread.id);

  const stopRetrying = (threadId: ThreadId) => {
    const retry = retries.get(threadId);
    if (retry?.kind === "waiting") clearTimeout(retry.timer);
    retries.delete(threadId);
  };

  const publish = (threadId: ThreadId) => {
    const saved = readThreadById(db, threadId);
    if (saved !== null) eventBus.publishSync({ kind: "thread.upserted", thread: saved });
    return saved;
  };

  const save = (thread: Thread, pending: PendingEnvironmentMove | null): Thread => {
    stopRetrying(thread.id);
    writePendingMove(db, thread.id, pending);
    return publish(thread.id) ?? thread;
  };

  const checkTarget = Effect.fn("ThreadService.checkPendingEnvironmentMove")(function* (
    thread: Thread,
    target: PendingEnvironmentMove["to"],
    input: QueueEnvironmentMoveInput,
  ) {
    const project = yield* deps.getProject(thread.projectId).pipe(Effect.mapError(invalid));
    const plan = planEnvironmentMove({
      thread,
      project,
      target,
      requestedCwd: input.targetCwd,
      isRunning: false,
      isLocalDirectory,
      expandLocalPath,
    });
    if (plan.kind === "rejected") {
      return yield* new EnvironmentMoveError({ reason: plan.reason, detail: plan.detail });
    }
  });

  /** Decides on the thread as it is now, inside its turn boundary, so no turn starts meanwhile. */
  const decide = Effect.fn("ThreadService.decideEnvironmentMove")(function* (
    threadId: ThreadId,
    picked: Thread,
    target: PendingEnvironmentMove["to"],
    input: QueueEnvironmentMoveInput,
  ) {
    const thread = readThreadById(db, threadId);
    if (thread === null) return yield* notFound(threadId);
    if (bindingId(thread.environment) !== bindingId(picked.environment)) {
      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: `This thread moved to ${environmentLabel(thread.environment)} while you picked. Pick again.`,
      });
    }

    const decision = decidePendingMove({
      thread,
      target,
      folder: input,
      isRunning: isRunning(thread),
      now: new Date().toISOString(),
    });
    switch (decision.kind) {
      case "move-now": {
        stopRetrying(threadId);
        const pendingRequestId = readPendingMoveRequestId(db, threadId);
        moving.set(threadId, target);
        const moved = yield* deps
          .moveNow(threadId, input, pendingRequestId)
          .pipe(Effect.ensuring(Effect.sync(() => moving.delete(threadId))));
        return { kind: "moved", ...moved } satisfies QueueEnvironmentMoveResult;
      }
      case "unchanged":
        return { kind: "unchanged", thread } satisfies QueueEnvironmentMoveResult;
      case "cancel": {
        const retry = retries.get(threadId);
        const { pendingEnvironmentMove: dropped, status } = thread;
        if (status.kind === "error" && status.message === dropped?.failure) {
          deps.updateThreadStatus(threadId, { kind: "idle" });
        }
        const cancelled = save(thread, null);
        if (retry?.after === "drain") boundary.requestDrain(threadId);
        return { kind: "cancelled", thread: cancelled } satisfies QueueEnvironmentMoveResult;
      }
      case "queue":
        yield* checkMovable(db, threadId);
        yield* checkTarget(thread, target, input);
        if (!deps.activeRuns.has(threadId) && !isBusy(thread)) boundary.requestDrain(threadId);
        return {
          kind: "queued",
          thread: save(thread, decision.pending),
        } satisfies QueueEnvironmentMoveResult;
    }
  });

  const request = Effect.fn("ThreadService.queueEnvironmentMove")(function* (
    threadId: ThreadId,
    input: QueueEnvironmentMoveInput,
  ) {
    const picked = readThreadById(db, threadId);
    if (picked === null) return yield* notFound(threadId);
    const inFlight = moving.get(threadId);
    if (inFlight !== undefined) {
      return yield* new EnvironmentMoveError({
        reason: "conflict",
        detail: `This thread is already moving to ${environmentLabel(inFlight)}. Pick again once the move finishes.`,
      });
    }

    const target = yield* deps
      .resolveEnvironment(input.targetEnvironmentId)
      .pipe(Effect.mapError(directoryMoveError));
    return yield* boundary.runEffect(threadId, decide(threadId, picked, target, input));
  });

  const reject = (threadId: ThreadId, requestId: string | null, message: string) => {
    stopRetrying(threadId);
    if (!failPendingMoveIfCurrent(db, threadId, requestId, message)) return;
    if (deps.updateThreadStatus(threadId, { kind: "error", message }) === null) publish(threadId);
  };

  const retryLater = (threadId: ThreadId, delayMs: number, after: AfterPendingMove) => {
    const attempt = (retries.get(threadId)?.attempt ?? 0) + 1;
    const timer = setTimeout(() => {
      const retry = retries.get(threadId);
      if (retry?.kind !== "waiting" || retry.timer !== timer) return;

      retries.set(threadId, { kind: "due", attempt, after: retry.after });
      const retried = retry.after === "drain" ? deps.drainQueue(threadId) : applyAlone(threadId);
      retried.catch((error: unknown) => {
        Effect.runFork(Effect.logWarning(`Kept the move of thread ${threadId}. ${String(error)}`));
      });
    }, delayMs);
    retries.set(threadId, {
      kind: "waiting",
      attempt,
      timer,
      retryAt: Date.now() + delayMs,
      after,
    });
  };

  /**
   * Applies the thread's waiting move, if any. The caller holds the thread's turn boundary. A move
   * that couldn't reach its machine stays waiting and retries; a definite no stops it and shows
   * why on the thread until it is retried or dropped. A send during the wait asks for the queue, so a held one starts after all,
   * even when the attempt that moves it was queued to hold before the send's own attempt failed.
   */
  const applyPending = async (
    threadId: ThreadId,
    after: AfterPendingMove,
  ): Promise<PendingMoveOutcome> => {
    if (!hasPendingEnvironmentMove(db, threadId)) return { kind: "none" };
    const thread = readThreadById(db, threadId);
    const pending = thread?.pendingEnvironmentMove;
    if (thread === null || pending === undefined || deps.activeRuns.has(threadId) || isBusy(thread))
      return { kind: "none" };
    if (beforeMove(db, threadId)) {
      if (after === "hold") boundary.requestDrain(threadId);
      return { kind: "none" };
    }

    const early = retries.get(threadId)?.kind === "waiting";
    const requestId = readPendingMoveRequestId(db, threadId);
    moving.set(threadId, pending.to);
    const { to, queuedAt: _queuedAt, ...folder } = pending;
    const input = { targetEnvironmentId: to?.id ?? null, ...folder };
    const exit = await Effect.runPromiseExit(
      deps.moveAtTurnEnd(threadId, input, requestId),
    ).finally(() => moving.delete(threadId));
    if (Exit.isSuccess(exit)) {
      const wanted = mergeAfterPendingMove(after, retries.get(threadId)?.after);
      stopRetrying(threadId);
      if (after === "hold" && wanted === "drain") boundary.requestDrain(threadId);
      return { kind: "moved" };
    }

    const latest = readThreadById(db, threadId);
    const unchanged = readPendingMoveRequestId(db, threadId) === requestId;
    if (latest === null || isRunning(latest) || !unchanged) return { kind: "none" };

    // A send during the backoff tries again early, but only an attempt that starts once the timer
    // is due counts, even when the early one fails after the timer has fired.
    const failure = describeFailure(exit.cause);
    const retry = retries.get(threadId);
    const nextAfter = mergeAfterPendingMove(after, retry?.after);
    if (failure.kind === "transient" && early && retry !== undefined) {
      retries.set(threadId, { ...retry, after: nextAfter });
      const delayMs = retry.kind === "waiting" ? Math.max(0, retry.retryAt - Date.now()) : 0;
      return { ...failure, kind: "retrying", delayMs };
    }

    const outcome = decidePendingMoveFailure({
      failure,
      attempt: retry?.attempt ?? 0,
      delaysMs: deps.retryDelaysMs ?? RETRY_DELAYS_MS,
    });
    const label = environmentLabel(pending.to);
    if (outcome.kind === "rejected") {
      reject(threadId, requestId, `Could not move this thread to ${label}. ${outcome.detail}`);
    } else {
      retryLater(threadId, outcome.delayMs, nextAfter);
    }
    Effect.runFork(
      Effect.logWarning(
        `Move of thread ${threadId} to ${label}: ${outcome.kind}. ${outcome.detail}`,
      ),
    );
    return outcome;
  };

  /** Applies the waiting move on its own, as after a failed turn, which leaves the queue held. */
  const applyAlone = (threadId: ThreadId): Promise<PendingMoveOutcome> =>
    boundary.run(threadId, () => applyPending(threadId, "hold"));

  /**
   * A restart interrupts the turn a move waited on, so each waiting move applies now and its queue
   * starts after it, as at a turn end. A send meanwhile queues behind the saved messages. After a
   * failed turn the move applies alone and the queue stays held.
   */
  const resumeLeftovers = (): void => {
    for (const { threadId, lastTurnFailed } of listPendingMoveThreads(db)) {
      const resumed = lastTurnFailed ? applyAlone(threadId) : deps.drainQueue(threadId);
      resumed.catch((error: unknown) => {
        Effect.runFork(Effect.logWarning(`Kept the move of thread ${threadId}. ${String(error)}`));
      });
    }
  };

  const dispose = () => {
    for (const retry of retries.values()) if (retry.kind === "waiting") clearTimeout(retry.timer);
    retries.clear();
  };

  return { request, applyPending, applyAlone, resumeLeftovers, dispose };
};
