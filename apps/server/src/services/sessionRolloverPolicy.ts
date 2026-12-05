import {
  contextOccupancyTokens,
  defaultCompactAtTokens,
  sessionWindowTokens,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";

export const MIN_TURNS_BEFORE_AUTO_ROLLOVER = 2;
// A session that starts this close to the budget cannot be saved by a reset.
const BASELINE_HEADROOM = 0.9;

export type AutoRolloverDecision =
  | { readonly kind: "rollover"; readonly usedTokens: number; readonly budgetTokens: number }
  | {
      readonly kind: "skip";
      readonly reason:
        | "no-usage"
        | "disabled"
        | "under-budget"
        | "too-few-turns"
        | "baseline-over-budget";
    };

/** The tokens a thread may fill before Scuttle resets it, or null when the user opted out. */
export const compactBudgetTokens = (
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
): number | null => {
  const window = sessionWindowTokens(thread.modelSelection.model, thread.lastUsage, turns);
  const budget = thread.compactAtTokens ?? defaultCompactAtTokens(window);
  return budget >= window ? null : budget;
};

/** Whether a Bot's thread should reset its session now that a turn completed. */
export const decideAutoRollover = (
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
): AutoRolloverDecision => {
  if (thread.lastUsage === undefined) return { kind: "skip", reason: "no-usage" };
  const budgetTokens = compactBudgetTokens(thread, turns);
  if (budgetTokens === null) return { kind: "skip", reason: "disabled" };
  const usedTokens = contextOccupancyTokens(thread.lastUsage);
  if (usedTokens < budgetTokens) return { kind: "skip", reason: "under-budget" };
  const epoch = thread.sessionEpoch ?? 0;
  const completed = turns.filter(
    (t) => (t.sessionEpoch ?? 0) === epoch && t.status === "completed" && t.origin !== "bounce",
  );
  if (completed.length < MIN_TURNS_BEFORE_AUTO_ROLLOVER) {
    return { kind: "skip", reason: "too-few-turns" };
  }
  const baseline = completed.find((t) => t.usage !== undefined)?.usage;
  if (baseline && contextOccupancyTokens(baseline) >= budgetTokens * BASELINE_HEADROOM) {
    return { kind: "skip", reason: "baseline-over-budget" };
  }
  return { kind: "rollover", usedTokens, budgetTokens };
};
