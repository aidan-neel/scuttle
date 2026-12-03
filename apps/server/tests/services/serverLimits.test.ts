import { describe, expect, it } from "bun:test";
import { defaultServerConfig } from "../../src/config.ts";
import { DEFAULT_CREW_LIMITS, readCrewLimits, readServerLimits } from "../../src/serverLimits.ts";

describe("server limits", () => {
  it("bound workers and turns when the environment sets nothing", () => {
    expect(readServerLimits({})).toEqual({
      maxActiveWorkers: 12,
      maxTurnMs: 4 * 60 * 60 * 1000,
    });
  });

  it("come from the environment", () => {
    expect(
      readServerLimits({ SCUTTLE_MAX_ACTIVE_WORKERS: "3", SCUTTLE_MAX_TURN_MINUTES: " 30 " }),
    ).toEqual({ maxActiveWorkers: 3, maxTurnMs: 30 * 60 * 1000 });
  });

  it("use the default for an empty value", () => {
    expect(readServerLimits({ SCUTTLE_MAX_ACTIVE_WORKERS: "" })).toEqual(readServerLimits({}));
  });

  it("are off at 0", () => {
    expect(
      readServerLimits({ SCUTTLE_MAX_ACTIVE_WORKERS: "0", SCUTTLE_MAX_TURN_MINUTES: "0" }),
    ).toEqual({ maxActiveWorkers: null, maxTurnMs: null });
  });

  for (const [name, value] of [
    ["SCUTTLE_MAX_ACTIVE_WORKERS", "many"],
    ["SCUTTLE_MAX_ACTIVE_WORKERS", "2.5"],
    ["SCUTTLE_MAX_ACTIVE_WORKERS", "-1"],
    ["SCUTTLE_MAX_TURN_MINUTES", "4h"],
    ["SCUTTLE_MAX_TURN_MINUTES", "99999999"],
  ] as const) {
    it(`reject ${name}=${value} with the name, the value, and the accepted range`, () => {
      const read = () => readServerLimits({ [name]: value });
      expect(read).toThrow(`${name} must be a whole number from 0 to`);
      expect(read).toThrow(`but it is "${value}"`);
    });
  }

  it("keep an explicit override over the environment", () => {
    const limits = { maxActiveWorkers: 2, maxTurnMs: null };
    expect(defaultServerConfig({ limits }).limits).toEqual(limits);
  });
});

describe("crew limits", () => {
  it("cap worker turns, worker and crew spend, and review rounds by default", () => {
    expect(readCrewLimits({})).toEqual(DEFAULT_CREW_LIMITS);
  });

  it("come from the environment and are off at 0", () => {
    expect(
      readCrewLimits({
        SCUTTLE_WORKER_MAX_TURNS: "40",
        SCUTTLE_WORKER_MAX_COST_USD: "0",
        SCUTTLE_CREW_MAX_COST_USD: "60",
        SCUTTLE_MAX_REVIEW_ROUNDS: "0",
      }),
    ).toEqual({
      workerMaxTurns: 40,
      workerMaxCostUsd: null,
      crewMaxCostUsd: 60,
      maxReviewRounds: null,
    });
  });

  it("reject a value that is not a whole number with the variable name", () => {
    expect(() => readCrewLimits({ SCUTTLE_MAX_REVIEW_ROUNDS: "two" })).toThrow(
      "SCUTTLE_MAX_REVIEW_ROUNDS must be a whole number from 0 to",
    );
  });
});
