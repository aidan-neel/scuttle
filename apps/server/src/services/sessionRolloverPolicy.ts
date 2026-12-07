import {
  contextOccupancyTokens,
  effectiveCompactAtTokens,
  estimateEpochContextTokens,
  sessionWindowTokens,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";

export type AutoRolloverDecision =
  | { readonly kind: "rollover"; readonly usedTokens: number; readonly budgetTokens: number }
  | { readonly kind: "skip"; readonly reason: "under-budget" | "no-completed-turn" };

/** The tokens a thread may fill before Scuttle resets it. */
export const compactBudgetTokens = (thread: Thread, turns: ReadonlyArray<ThreadTurn>): number =>
  effectiveCompactAtTokens(
    thread.compactAtTokens,
    sessionWindowTokens(thread.modelSelection.model, thread.lastUsage, turns),
  );

const hasCompletedTurn = (
  turns: ReadonlyArray<ThreadTurn>,
  epoch: number,
  except?: ThreadTurn,
): boolean =>
  turns.some(
    (t) =>
      t.id !== except?.id &&
      (t.sessionEpoch ?? 0) === epoch &&
      t.status === "completed" &&
      t.origin !== "bounce",
  );

const sessionOccupancyTokens = (thread: Thread, turns: ReadonlyArray<ThreadTurn>): number =>
  thread.lastUsage !== undefined
    ? contextOccupancyTokens(thread.lastUsage)
    : estimateEpochContextTokens({
        turns,
        sessionEpoch: thread.sessionEpoch ?? 0,
        activeSummary: thread.activeSummary,
      });

/** Whether a thread should reset its session now that a turn completed. */
export const decideAutoRollover = (
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
): AutoRolloverDecision => {
  const budgetTokens = compactBudgetTokens(thread, turns);
  const usedTokens = sessionOccupancyTokens(thread, turns);
  if (usedTokens < budgetTokens) return { kind: "skip", reason: "under-budget" };
  if (!hasCompletedTurn(turns, thread.sessionEpoch ?? 0)) {
    return { kind: "skip", reason: "no-completed-turn" };
  }

  return { kind: "rollover", usedTokens, budgetTokens };
};

const CONTEXT_OVERFLOW_PATTERNS: ReadonlyArray<RegExp> = [
  /context[_ ]length[_ ]exceeded/i,
  /maximum context length/i,
  /prompt is too long/i,
  /input length.*exceeds/i,
  /exceeds? (?:the )?(?:model'?s? )?context window/i,
  /too many tokens/i,
];

export const isContextOverflowError = (message: string): boolean =>
  CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message));

/**
 * Whether a turn that overflowed its context should be retried in a compacted session. A turn
 * that overflowed a session with no completed turn before it cannot be saved by a reset, which is
 * also what stops the retry itself from retrying.
 */
export const decideOverflowRecovery = (
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
  failed: ThreadTurn,
): boolean => {
  const epoch = failed.sessionEpoch ?? 0;

  return (
    failed.status === "failed" &&
    isContextOverflowError(failed.error ?? "") &&
    (thread.sessionEpoch ?? 0) === epoch &&
    hasCompletedTurn(turns, epoch, failed)
  );
};
