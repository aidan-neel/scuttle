import { describe, expect, test } from "bun:test";
import type { UsageTimePoint } from "@scuttle/contracts";
import { formatAxisUsd } from "../../../src/components/settings/usage/usageFormat.ts";
import { segmentsOf } from "../../../src/components/settings/usage/usageMetric.ts";

const POINT: UsageTimePoint = {
  bucket: "2026-12-01",
  label: "Dec 1",
  costUsd: 4,
  processedTokens: 300,
  sessions: 2,
  byProvider: [
    { providerKind: "codex", processedTokens: 100 },
    { providerKind: "claude", processedTokens: 200 },
    { providerKind: "muse", processedTokens: 0 },
  ],
};

describe("segmentsOf", () => {
  test("stacks tokens by provider in a fixed order and drops empty providers", () => {
    expect(segmentsOf(POINT, "tokens", null).map(({ key, amount }) => [key, amount])).toEqual([
      ["claude", 200],
      ["codex", 100],
    ]);
  });

  test("draws cost as one part, in the provider's colour while one is picked", () => {
    const [all] = segmentsOf(POINT, "cost", null);
    const [claude] = segmentsOf(POINT, "cost", "claude");

    expect(all?.amount).toBe(4);
    expect(all?.color).toBe("var(--color-primary)");
    expect(claude?.color).toBe("var(--usage-claude)");
  });

  test("draws nothing for a day without spend", () => {
    expect(segmentsOf({ ...POINT, costUsd: 0 }, "cost", null)).toEqual([]);
  });
});

describe("formatAxisUsd", () => {
  test.each([
    [0, "$0"],
    [20, "$20"],
    [0.5, "$0.50"],
    [1_500, "$1.5k"],
  ])("labels a %p tick as %p", (amount, label) => {
    expect(formatAxisUsd(amount)).toBe(label);
  });
});
