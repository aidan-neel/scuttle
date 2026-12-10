import type { EnvironmentBinding, PendingEnvironmentMove, Thread } from "@scuttle/contracts";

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
  readonly isRunning: boolean;
  readonly now: string;
}): PendingMoveDecision => {
  const { thread, target } = input;
  const pending = thread.pendingEnvironmentMove;
  const targetId = bindingId(target);
  if (targetId === bindingId(thread.environment)) {
    return pending === undefined ? { kind: "unchanged" } : { kind: "cancel" };
  }

  if (!input.isRunning) return { kind: "move-now" };
  if (pending !== undefined && bindingId(pending.to) === targetId) return { kind: "unchanged" };

  return { kind: "queue", pending: { to: target, queuedAt: input.now } };
};
