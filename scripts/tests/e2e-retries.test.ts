import { describe, expect, it } from "bun:test";
import { withRetries } from "../e2e/run.ts";
import type { ScenarioResult } from "../e2e/scenarioKit.ts";

const result = (id: number, status: ScenarioResult["status"]): ScenarioResult => ({
  id,
  name: `scenario ${id}`,
  status,
  checks: [],
  notes: [],
  screenshots: [],
  consoleErrors: [],
  networkFailures: [],
  durationMs: 0,
});

describe("withRetries", () => {
  it("re-runs only the failed scenarios and keeps the retry's result", async () => {
    const asked: Array<ReadonlyArray<number>> = [];
    const results = await withRetries([result(1, "pass"), result(2, "fail")], 1, async (only) => {
      asked.push([...only]);
      return [result(2, "pass")];
    });

    expect(asked).toEqual([[2]]);
    expect(results.map((r) => [r.id, r.status])).toEqual([
      [1, "pass"],
      [2, "pass"],
    ]);
  });

  it("stops after the given number of retries when a scenario keeps failing", async () => {
    let runs = 0;
    const results = await withRetries([result(3, "fail")], 2, async () => {
      runs++;
      return [result(3, "fail")];
    });

    expect(runs).toBe(2);
    expect(results[0]?.status).toBe("fail");
  });

  it("never re-runs when retries is zero or everything passed", async () => {
    let runs = 0;
    const run = async () => {
      runs++;
      return [];
    };

    await withRetries([result(4, "fail")], 0, run);
    await withRetries([result(5, "pass")], 3, run);

    expect(runs).toBe(0);
  });
});
