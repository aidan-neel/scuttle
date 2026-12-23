import type { ProviderKind, UsageTimePoint } from "@scuttle/contracts";
import {
  formatAxisTokens,
  formatAxisUsd,
  formatTokens,
  formatUsd,
  PROVIDER_META,
  PROVIDER_ORDER,
} from "./usageFormat.ts";

export type UsageMetric = "cost" | "tokens";

export interface Measured {
  readonly costUsd: number;
  readonly processedTokens: number;
}

interface MetricView {
  readonly amountOf: (entry: Measured) => number;
  readonly format: (amount: number) => string;
  readonly formatTick: (amount: number) => string;
}

export const METRIC_VIEW: Record<UsageMetric, MetricView> = {
  cost: {
    amountOf: (entry) => entry.costUsd,
    format: formatUsd,
    formatTick: formatAxisUsd,
  },
  tokens: {
    amountOf: (entry) => entry.processedTokens,
    format: formatTokens,
    formatTick: formatAxisTokens,
  },
};

export const OTHER_METRIC: Record<UsageMetric, UsageMetric> = { cost: "tokens", tokens: "cost" };

/** The one colour a chart uses when its bars cannot be split by provider. */
export const TOTAL_COLOR = "var(--color-primary)";

export interface UsageSegment {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly amount: number;
}

/**
 * The parts of one bar, bottom first. The report only splits tokens by provider, so a cost bar is
 * one part.
 */
export const segmentsOf = (
  point: UsageTimePoint,
  metric: UsageMetric,
  only: ProviderKind | null,
): ReadonlyArray<UsageSegment> => {
  if (metric === "cost") {
    if (point.costUsd <= 0) return [];
    const color = only === null ? TOTAL_COLOR : PROVIDER_META[only].color;
    return [{ key: "cost", label: "Cost", color, amount: point.costUsd }];
  }

  return PROVIDER_ORDER.flatMap((kind) => {
    const amount = point.byProvider.find((entry) => entry.providerKind === kind)?.processedTokens;
    return amount === undefined || amount <= 0
      ? []
      : [{ key: kind, ...PROVIDER_META[kind], amount }];
  });
};
