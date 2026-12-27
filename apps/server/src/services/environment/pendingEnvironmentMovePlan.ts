import type {
  EnvironmentBinding,
  PendingEnvironmentMove,
  QueueEnvironmentMoveInput,
  Thread,
} from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";

export type PendingMoveDecision =
  | { readonly kind: "move-now" }
  | { readonly kind: "queue"; readonly pending: PendingEnvironmentMove }
  | { readonly kind: "cancel" }
  | { readonly kind: "unchanged" };

const bindingId = (binding: EnvironmentBinding | null | undefined) => binding?.id ?? null;

/**
 * Decides what picking a machine does. An idle thread moves now. A busy one keeps its turn and
 * queues the move for when the turn ends; picking the machine it already runs on drops that move.
 */
export const decidePendingMove = (input: {
  readonly thread: Thread;
  readonly target: EnvironmentBinding | null;
  readonly folder: Pick<QueueEnvironmentMoveInput, "targetCwd" | "targetProjectId">;
  readonly isRunning: boolean;
  readonly now: string;
}): PendingMoveDecision => {
  const { thread, target } = input;
  const { targetCwd, targetProjectId } = input.folder;
  const pending = thread.pendingEnvironmentMove;
  const targetId = bindingId(target);
  if (targetId === bindingId(thread.environment)) {
    return pending === undefined ? { kind: "unchanged" } : { kind: "cancel" };
  }

  if (!input.isRunning) return { kind: "move-now" };
  const isQueued =
    pending !== undefined &&
    pending.failure === undefined &&
    bindingId(pending.to) === targetId &&
    pending.targetCwd === targetCwd &&
    pending.targetProjectId === targetProjectId;
  if (isQueued) return { kind: "unchanged" };

  return {
    kind: "queue",
    pending: {
      to: target,
      queuedAt: input.now,
      ...omitUndefined({ targetCwd, targetProjectId }),
    },
  };
};

/** Whether the queue starts once the waiting move applies, or stays held after a failed turn. */
export type AfterPendingMove = "drain" | "hold";

/** Merges what an attempt asks for with what the waiting move recorded: any ask to drain wins. */
export const mergeAfterPendingMove = (
  asked: AfterPendingMove,
  recorded: AfterPendingMove | undefined,
): AfterPendingMove => (asked === "drain" || recorded === "drain" ? "drain" : "hold");

/** What applying a waiting move did. Only `none` and `moved` let the queue run next. */
export type PendingMoveOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "moved" }
  | { readonly kind: "retrying"; readonly detail: string; readonly delayMs: number }
  | { readonly kind: "rejected"; readonly detail: string };

export type PendingMoveFailure =
  | { readonly kind: "transient"; readonly detail: string }
  | { readonly kind: "rejected"; readonly detail: string };

/**
 * Splits a failed move into one worth retrying (the directory or the handoff couldn't be reached)
 * and a definite no (the machine isn't linked, the folder is gone, the thread is already there).
 * `attempt` counts the retries already made; once `delaysMs` runs out the move is rejected.
 */
export const decidePendingMoveFailure = (input: {
  readonly failure: PendingMoveFailure;
  readonly attempt: number;
  readonly delaysMs: ReadonlyArray<number>;
}): Exclude<PendingMoveOutcome, { readonly kind: "none" | "moved" }> => {
  const { failure, attempt, delaysMs } = input;
  if (failure.kind === "rejected") return failure;

  const delayMs = delaysMs[attempt];
  if (delayMs === undefined) {
    return {
      kind: "rejected",
      detail: `${failure.detail} Gave up after ${attempt + 1} tries.`,
    };
  }
  return { kind: "retrying", detail: failure.detail, delayMs };
};
