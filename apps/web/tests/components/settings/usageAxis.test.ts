import { describe, expect, test } from "bun:test";
import { axisTicks } from "../../../src/components/settings/usage/usageAxis.ts";
import { formatAxisTokens } from "../../../src/components/settings/usage/usageFormat.ts";

describe("usage chart axis ticks", () => {
  test("round the step to a value people write down, not a third of a rounded max", () => {
    const { ticks } = axisTicks(2_000_000_000);

    expect(ticks.map(formatAxisTokens)).toEqual(["0", "1B", "2B", "3B"]);
  });

  test("land on 2.5M steps instead of 666.7M thirds", () => {
    const { ticks } = axisTicks(6_000_000);

    expect(ticks.map(formatAxisTokens)).toEqual(["0", "2M", "4M", "6M"]);
  });

  test("keep the top tick at or above the peak so the line never leaves the plot", () => {
    for (const peak of [1, 950, 12_345, 1_250_000, 7_300_000_000]) {
      expect(axisTicks(peak).max).toBeGreaterThanOrEqual(peak);
    }
  });

  test("uses a fixed scale for an empty series", () => {
    expect(axisTicks(0).ticks).toEqual([0, 1000, 2000, 3000]);
  });
});
