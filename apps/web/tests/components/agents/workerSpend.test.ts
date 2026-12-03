import { describe, expect, test } from "bun:test";
import { workerSpendLabel } from "../../../src/components/agents/crewModel.ts";

describe("workerSpendLabel", () => {
  test("show spend against the worker's cap", () => {
    expect(workerSpendLabel(1.234, { maxTurns: 500, maxCostUsd: 25 })).toBe("$1.23 of $25.00");
  });

  test("count a worker with no settled turn yet as nothing spent", () => {
    expect(workerSpendLabel(undefined, { maxTurns: null, maxCostUsd: 25 })).toBe("$0.00 of $25.00");
  });

  test("never show NaN for a cost that is not a number", () => {
    expect(workerSpendLabel(Number.NaN, { maxTurns: null, maxCostUsd: 5 })).toBe("$0.00 of $5.00");
    expect(workerSpendLabel(Number.NaN, undefined)).toBeNull();
  });

  test("show only the spend when the worker has no cost cap", () => {
    expect(workerSpendLabel(2, { maxTurns: 100, maxCostUsd: null })).toBe("$2.00");
    expect(workerSpendLabel(2, undefined)).toBe("$2.00");
  });

  test("show nothing when there is no cap and nothing spent", () => {
    expect(workerSpendLabel(0, undefined)).toBeNull();
    expect(workerSpendLabel(undefined, { maxTurns: 100, maxCostUsd: null })).toBeNull();
  });
});
