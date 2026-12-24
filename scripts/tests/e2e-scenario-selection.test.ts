import { describe, expect, it } from "bun:test";
import { parseOnly, selectedScenarios, selectScenarioIds } from "../e2e/scenarioSelection.ts";
import { SCENARIOS } from "../e2e/scenarios.ts";

describe("parseOnly", () => {
  it("selects every scenario when the option is missing", () => {
    expect(parseOnly(undefined)).toBeNull();
    expect(selectedScenarios(null)).toEqual([...SCENARIOS]);
  });

  it("reads a comma-separated list of ids", () => {
    const only = parseOnly("18, 28,18");

    expect(only).toEqual(new Set([18, 28]));
    expect(selectedScenarios(only).map((scenario) => scenario.id)).toEqual([18, 28]);
  });

  it.each(["", "18,", "abc", "18.5", "28px", "9999"])(
    "rejects %p, which names no scenario",
    (raw) => {
      expect(() => parseOnly(raw)).toThrow("--only names no scenario");
    },
  );
});

describe("selectScenarioIds", () => {
  it("refuses to combine an id list with a shard", () => {
    expect(() => selectScenarioIds("1", "1/6")).toThrow("not both");
  });
});
