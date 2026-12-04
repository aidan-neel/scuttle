import { describe, expect, test } from "bun:test";
import { workerSpendLabel } from "../../../src/components/agents/crewModel.ts";

describe("workerSpendLabel", () => {
  test("show plain spend with no cap denominator", () => {
    expect(workerSpendLabel(1.234)).toBe("$1.23");
    expect(workerSpendLabel(250)).toBe("$250.00");
  });

  test("show nothing when the worker has spent nothing yet", () => {
    expect(workerSpendLabel(undefined)).toBeNull();
    expect(workerSpendLabel(0)).toBeNull();
  });

  test("never show NaN for a cost that is not a number", () => {
    expect(workerSpendLabel(Number.NaN)).toBeNull();
  });
});
