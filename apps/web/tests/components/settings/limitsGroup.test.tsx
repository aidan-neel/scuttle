import { describe, expect, test } from "bun:test";
import type { ActiveLimits } from "@scuttle/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { LimitsGroup, limitRows } from "../../../src/components/settings/LimitsGroup.tsx";
import { filterSettingsGroups } from "../../../src/components/settings/sections.ts";

const LIMITS: ActiveLimits = {
  maxActiveWorkers: 12,
  maxTurnMinutes: 240,
  workerMaxTurns: 500,
  workerMaxCostUsd: 25,
  crewMaxCostUsd: 150,
  maxReviewRounds: 1,
};

const sectionIds = (query: string) =>
  filterSettingsGroups(query).flatMap((group) => group.sections.map((section) => section.id));

describe("limitRows", () => {
  test("show each active cap next to the variable that sets it", () => {
    expect(limitRows(LIMITS).map((row) => [row.envVar, row.value])).toEqual([
      ["SCUTTLE_MAX_ACTIVE_WORKERS", "12 workers"],
      ["SCUTTLE_MAX_TURN_MINUTES", "240 min"],
      ["SCUTTLE_WORKER_MAX_TURNS", "500 steps"],
      ["SCUTTLE_WORKER_MAX_COST_USD", "$25.00"],
      ["SCUTTLE_CREW_MAX_COST_USD", "$150.00"],
      ["SCUTTLE_MAX_REVIEW_ROUNDS", "1 round"],
    ]);
  });

  test("say no limit for a cap turned off", () => {
    const rows = limitRows({ ...LIMITS, crewMaxCostUsd: null, maxReviewRounds: null });
    expect(rows.find((row) => row.envVar === "SCUTTLE_CREW_MAX_COST_USD")?.value).toBe("No limit");
    expect(rows.find((row) => row.envVar === "SCUTTLE_MAX_REVIEW_ROUNDS")?.value).toBe("No limit");
  });
});

describe("LimitsGroup", () => {
  test("render the caps and say the next message starts a fresh request budget", () => {
    const html = renderToStaticMarkup(<LimitsGroup limits={LIMITS} />);
    expect(html).toContain("Limits");
    expect(html).toContain("Crew budget per request");
    expect(html).toContain("$150.00");
    expect(html).toContain("SCUTTLE_MAX_REVIEW_ROUNDS");
    expect(html).toContain("Your next message starts a fresh budget.");
    expect(html).not.toContain("NaN");
  });
});

describe("settings search", () => {
  test.each(["budget", "limit", "cap", "review", "cost"])("find Environment for %s", (query) => {
    expect(sectionIds(query)).toContain("environment");
  });
});
