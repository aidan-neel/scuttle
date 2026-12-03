import { describe, expect, it } from "bun:test";
import { DEFAULT_CREW_LIMITS } from "../../src/serverLimits.ts";
import {
  exhaustedBudget,
  overrunBudget,
  resolveWorkerBudget,
} from "../../src/services/agent/agentBudget.ts";

describe("worker budgets", () => {
  it("take the server limit when the request names none", () => {
    expect(resolveWorkerBudget({}, DEFAULT_CREW_LIMITS)).toEqual({
      maxTurns: DEFAULT_CREW_LIMITS.workerMaxTurns,
      maxCostUsd: DEFAULT_CREW_LIMITS.workerMaxCostUsd,
    });
  });

  it("take a request below the server limit but never one above it", () => {
    expect(resolveWorkerBudget({ maxTurns: 20, maxCostUsd: 1_000 }, DEFAULT_CREW_LIMITS)).toEqual({
      maxTurns: 20,
      maxCostUsd: DEFAULT_CREW_LIMITS.workerMaxCostUsd,
    });
  });

  it("take the request as is when the server sets no limit", () => {
    const unlimited = { ...DEFAULT_CREW_LIMITS, workerMaxTurns: null, workerMaxCostUsd: null };
    expect(resolveWorkerBudget({ maxTurns: 7 }, unlimited)).toEqual({
      maxTurns: 7,
      maxCostUsd: null,
    });
  });

  it("refuse another run once steps or spend reach the budget", () => {
    const budget = { maxTurns: 10, maxCostUsd: 2 };
    expect(exhaustedBudget(budget, { steps: 9, costUsd: 1.99 })).toBeNull();
    expect(exhaustedBudget(budget, { steps: 10, costUsd: 0 })).toContain("budget of 10 turns");
    expect(exhaustedBudget(budget, { steps: 0, costUsd: 2 })).toContain("spent $2.00 of its $2.00");
    expect(exhaustedBudget(undefined, { steps: 1_000, costUsd: 1_000 })).toBeNull();
  });

  it("stop a running worker only once a step goes past the turn budget", () => {
    const budget = { maxTurns: 10, maxCostUsd: 2 };
    expect(overrunBudget(budget, { steps: 10, costUsd: 5 })).toBeNull();
    expect(overrunBudget(budget, { steps: 11, costUsd: 0 })).toContain("went past its budget");
  });
});
