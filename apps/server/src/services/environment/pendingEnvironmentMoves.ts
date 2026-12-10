import type { Database } from "bun:sqlite";
import {
  environmentLabel,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  type PendingEnvironmentMove,
  type Project,
  type QueueEnvironmentMoveInput,
  type QueueEnvironmentMoveResult,
  type Thread,
} from "@scuttle/contracts";
import { type ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as EventBus from "../EventBus.ts";
import { readThreadById } from "../threadStore.ts";
import type { EnvironmentResolver } from "./EnvironmentDirectory.ts";
import { planEnvironmentMove } from "./environmentMovePlan.ts";
import { isLocalDirectory } from "./localFolder.ts";
import { decidePendingMove } from "./pendingEnvironmentMovePlan.ts";
import { EnvironmentMoveError, expandLocalPath, isBusy } from "./threadEnvironmentMove.ts";

type MoveThread = (
  threadId: ThreadId,
  input: MoveEnvironmentInput,
) => Effect.Effect<MoveThreadEnvironmentResult, EnvironmentMoveError>;

export interface PendingEnvironmentMoveDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly getProject: (id: ProjectId) => Effect.Effect<Project, { readonly message: string }>;
  readonly resolveEnvironment: EnvironmentResolver;
  /** Moves an idle thread and drains its queue. */
  readonly moveNow: MoveThread;
  /** Moves a thread whose turn just ended; the turn-end caller drains the queue. */
  readonly moveAtTurnEnd: MoveThread;
}

const writePendingMove = (
  db: Database,
  threadId: ThreadId,
  pending: PendingEnvironmentMove | null,
): void => {
  db.prepare(
    `UPDATE threads
     SET pending_environment_at = ?, pending_environment_id = ?, pending_environment_name = ?
     WHERE id = ?`,
  ).run(pending?.queuedAt ?? null, pending?.to?.id ?? null, pending?.to?.name ?? null, threadId);
};

const invalid = (error: { readonly message: string }) =>
  new EnvironmentMoveError({ reason: "invalid", detail: error.message });

/**
 * Queues a move to another machine behind the running turn and applies it once the turn ends,
 * before the next queued message starts. The move lives on the thread row, so every client sees
 * it and a restart still applies it.
 */
export const makePendingEnvironmentMoves = (deps: PendingEnvironmentMoveDeps) => {
  const { db, eventBus } = deps;
  const applying = new Map<ThreadId, Promise<void>>();

  const isRunning = (thread: Thread) => deps.activeRuns.has(thread.id) || isBusy(thread);

  const save = (thread: Thread, pending: PendingEnvironmentMove | null): Thread => {
    writePendingMove(db, thread.id, pending);
    const saved = readThreadById(db, thread.id) ?? thread;
    eventBus.publishSync({ kind: "thread.upserted", thread: saved });
    return saved;
  };

  const checkTarget = Effect.fn("ThreadService.checkPendingEnvironmentMove")(function* (
    thread: Thread,
    target: PendingEnvironmentMove["to"],
  ) {
    const project = yield* deps.getProject(thread.projectId).pipe(Effect.mapError(invalid));
    const plan = planEnvironmentMove({
      thread,
      project,
      target,
      requestedCwd: undefined,
      isRunning: false,
      isLocalDirectory,
      expandLocalPath,
    });
    if (plan.kind === "rejected") {
      return yield* new EnvironmentMoveError({ reason: plan.reason, detail: plan.detail });
    }
  });

  const request = Effect.fn("ThreadService.queueEnvironmentMove")(function* (
    threadId: ThreadId,
    input: QueueEnvironmentMoveInput,
  ) {
    const thread = readThreadById(db, threadId);
    if (thread === null) {
      return yield* new EnvironmentMoveError({
        reason: "not-found",
        detail: `Thread "${threadId}" was not found.`,
      });
    }

    const target = yield* deps
      .resolveEnvironment(input.targetEnvironmentId)
      .pipe(Effect.mapError(invalid));
    const decision = decidePendingMove({
      thread,
      target,
      isRunning: isRunning(thread),
      now: new Date().toISOString(),
    });

    switch (decision.kind) {
      case "move-now": {
        const moved = yield* deps.moveNow(threadId, input);
        return { kind: "moved", ...moved } satisfies QueueEnvironmentMoveResult;
      }
      case "unchanged":
        return { kind: "unchanged", thread } satisfies QueueEnvironmentMoveResult;
      case "cancel":
        return {
          kind: "cancelled",
          thread: save(thread, null),
        } satisfies QueueEnvironmentMoveResult;
      case "queue":
        yield* checkTarget(thread, target);
        return {
          kind: "queued",
          thread: save(thread, decision.pending),
        } satisfies QueueEnvironmentMoveResult;
    }
  });

  const apply = async (threadId: ThreadId): Promise<void> => {
    const thread = readThreadById(db, threadId);
    const pending = thread?.pendingEnvironmentMove;
    if (thread === null || pending === undefined || isRunning(thread)) return;

    const exit = await Effect.runPromiseExit(
      deps.moveAtTurnEnd(threadId, { targetEnvironmentId: pending.to?.id ?? null }),
    );
    if (Exit.isSuccess(exit)) return;

    const latest = readThreadById(db, threadId);
    if (latest === null || isRunning(latest)) return;
    save(latest, null);
    Effect.runFork(
      Effect.logWarning(
        `Dropped the move of thread ${threadId} to ${environmentLabel(pending.to)}. ${Cause.pretty(exit.cause)}`,
      ),
    );
  };

  /** Applies the thread's waiting move, if any. Concurrent calls share one attempt. */
  const applyAtTurnEnd = (threadId: ThreadId): Promise<void> => {
    const current = applying.get(threadId);
    if (current !== undefined) return current;

    const run = apply(threadId)
      .catch((error: unknown) => {
        Effect.runFork(Effect.logWarning(`Kept the move of thread ${threadId}. ${String(error)}`));
      })
      .finally(() => applying.delete(threadId));
    applying.set(threadId, run);
    return run;
  };

  /** A restart interrupts the turn a move waited on, so the move applies now. */
  const resumeLeftovers = (): void => {
    const rows = db
      .query<{ readonly id: string }, []>(
        "SELECT id FROM threads WHERE pending_environment_at IS NOT NULL",
      )
      .all();
    for (const row of rows) void applyAtTurnEnd(ThreadId.make(row.id));
  };

  return { request, applyAtTurnEnd, resumeLeftovers };
};
