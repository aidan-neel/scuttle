import { describe, expect, it } from "bun:test";
import type { ModelCategoryStats } from "@scuttle/contracts";
import { formatModelCategoryLine } from "../../src/services/ModelPerformanceService.ts";

const stat = (overrides: Partial<ModelCategoryStats>): ModelCategoryStats => ({
  providerId: "claude",
  model: "claude-opus-5-5",
  category: "all",
  attempts: 1,
  ratedCount: 0,
  passCount: 0,
  partialCount: 0,
  failCount: 0,
  passRate: 0,
  avgScore: 0,
  avgTokensPerSecond: 29,
  medianTokensPerSecond: 29,
  avgDurationMs: 11_000,
  avgCostUsd: 0.06,
  totalCostUsd: 0.06,
  reworkCounts: { none: 0, minor: 0, major: 0 },
  lastRunAt: "2026-11-29T00:00:00.000Z",
  ...overrides,
});

describe("formatModelCategoryLine", () => {
  it("says unscored instead of listing zero outcomes when no run is rated", () => {
    expect(formatModelCategoryLine(stat({}))).toBe(
      "claude-opus-5-5 — overall | 29.0 tok/s · 11.0s · $0.06 avg | 1 attempt, unscored",
    );
  });

  it("shows score and outcomes once runs are rated", () => {
    expect(
      formatModelCategoryLine(stat({ attempts: 2, ratedCount: 2, passCount: 2, avgScore: 9 })),
    ).toBe(
      "claude-opus-5-5 — 9.0/10 overall | 29.0 tok/s · 11.0s · $0.06 avg | 2 attempts (2 pass, 0 fail)",
    );
  });
});
