import {
  type ModelSelection,
  type ModelTierSize,
  mostConstrainedWindow,
  type ProviderUsageLimitSnapshot,
  type ResolvedModelTiers,
  slotValue,
  windowLimitsModel,
} from "@scuttle/contracts";

export const DEFAULT_MIN_REMAINING_PERCENT = 5;

const LADDER = ["nano", "small", "medium", "large", "xlarge", "max"] as const;

export interface QuotaPressure {
  readonly reason: "exhausted" | "low";
  readonly windowLabel: string;
  readonly remainingPercent: number;
  readonly resetsAt?: string;
}

export type SeatQuotaDecision =
  | { readonly kind: "unset"; readonly size: ModelTierSize }
  | { readonly kind: "primary"; readonly size: ModelTierSize; readonly selection: ModelSelection }
  | {
      readonly kind: "fallback";
      readonly size: ModelTierSize;
      readonly selection: ModelSelection;
      readonly fallbackSize: ModelTierSize;
      readonly skipped: ModelSelection;
      readonly pressure: QuotaPressure;
    }
  | {
      readonly kind: "constrained";
      readonly size: ModelTierSize;
      readonly selection: ModelSelection;
      readonly pressure: QuotaPressure;
    };

/** Larger seats first, since a smaller model is the worse substitute; design falls back down the ladder. */
export const fallbackSizes = (size: ModelTierSize): ReadonlyArray<ModelTierSize> => {
  if (size === "design") return LADDER.toReversed();
  const index = LADDER.indexOf(size);

  return [...LADDER.slice(index + 1), ...LADDER.slice(0, index).toReversed()];
};

export const selectionQuotaPressure = (
  selection: ModelSelection,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
  minRemainingPercent: number,
): QuotaPressure | undefined => {
  const snapshot = limits.find((entry) => entry.providerId === selection.providerId);
  const applicable = (snapshot?.windows ?? []).filter((window) =>
    windowLimitsModel(window, selection.model),
  );
  const window = mostConstrainedWindow(applicable);
  if (window === undefined) return undefined;

  const exhausted = window.status === "exhausted";
  if (!exhausted && window.remainingPercent >= minRemainingPercent) return undefined;

  return {
    reason: exhausted ? "exhausted" : "low",
    windowLabel: window.label,
    remainingPercent: window.remainingPercent,
    ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
  };
};

/** Keeps a seat whose provider has quota, else takes the nearest configured seat that does. */
export const pickQuotaAwareSeat = (input: {
  readonly tiers: ResolvedModelTiers;
  readonly size: ModelTierSize;
  readonly limits: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly minRemainingPercent?: number;
  /** Rules out substitute seats the caller could not start. */
  readonly eligible?: (selection: ModelSelection) => boolean;
}): SeatQuotaDecision => {
  const { tiers, size, limits } = input;
  const minRemaining = input.minRemainingPercent ?? DEFAULT_MIN_REMAINING_PERCENT;
  const selection = slotValue(tiers.sizes[size]);
  if (selection === undefined) return { kind: "unset", size };

  const pressure = selectionQuotaPressure(selection, limits, minRemaining);
  if (pressure === undefined) return { kind: "primary", size, selection };

  for (const candidateSize of fallbackSizes(size)) {
    const candidate = slotValue(tiers.sizes[candidateSize]);
    if (candidate === undefined || input.eligible?.(candidate) === false) continue;
    if (selectionQuotaPressure(candidate, limits, minRemaining) !== undefined) continue;
    return {
      kind: "fallback",
      size,
      selection: candidate,
      fallbackSize: candidateSize,
      skipped: selection,
      pressure,
    };
  }

  return { kind: "constrained", size, selection, pressure };
};
