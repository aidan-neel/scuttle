import type { ActiveLimits } from "@scuttle/contracts";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export interface ServerLimits {
  /** Delegated workers that can be active at once, across every project. Null means no limit. */
  readonly maxActiveWorkers: number | null;
  /** Working time one turn can use. Null means no limit. */
  readonly maxTurnMs: number | null;
}

export const DEFAULT_MAX_ACTIVE_WORKERS = 12;
export const DEFAULT_MAX_TURN_MINUTES = 240;

const MINUTE_MS = 60_000;
const MAX_WORKERS = 1_000;
const MAX_MINUTES = 7 * 24 * 60;

const readWholeNumber = (
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  fallback: number,
  max: number,
): number => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const schema = Schema.FiniteFromString.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 0, maximum: max }),
  );
  const decoded = Schema.decodeUnknownResult(schema)(raw);
  if (Result.isFailure(decoded))
    throw new Error(
      `${name} must be a whole number from 0 to ${max}, but it is "${raw}". Use 0 to turn the limit off, or unset it for the default of ${fallback}.`,
    );
  return decoded.success;
};

export const readServerLimits = (
  env: Readonly<Record<string, string | undefined>>,
): ServerLimits => {
  const workers = readWholeNumber(
    env,
    "SCUTTLE_MAX_ACTIVE_WORKERS",
    DEFAULT_MAX_ACTIVE_WORKERS,
    MAX_WORKERS,
  );
  const minutes = readWholeNumber(
    env,
    "SCUTTLE_MAX_TURN_MINUTES",
    DEFAULT_MAX_TURN_MINUTES,
    MAX_MINUTES,
  );
  return {
    maxActiveWorkers: workers === 0 ? null : workers,
    maxTurnMs: minutes === 0 ? null : minutes * MINUTE_MS,
  };
};

export interface CrewLimits {
  /** Tool-call steps one worker can take across all its runs. Null means no limit. */
  readonly workerMaxTurns: number | null;
  /** Dollars one worker can spend before Scuttle refuses it another run. Null means no limit. */
  readonly workerMaxCostUsd: number | null;
  /** Dollars the workers started for one request can spend together. Null means no limit. */
  readonly crewMaxCostUsd: number | null;
  /** Review rounds a parent can start for one request. Null means no limit. */
  readonly maxReviewRounds: number | null;
}

export const DEFAULT_CREW_LIMITS = {
  workerMaxTurns: 500,
  workerMaxCostUsd: 25,
  crewMaxCostUsd: 150,
  maxReviewRounds: 3,
} as const satisfies CrewLimits;

const MAX_STEPS = 100_000;
const MAX_DOLLARS = 100_000;
const MAX_ROUNDS = 100;

export const readCrewLimits = (env: Readonly<Record<string, string | undefined>>): CrewLimits => {
  const read = (name: string, fallback: number, max: number) => {
    const value = readWholeNumber(env, name, fallback, max);
    return value === 0 ? null : value;
  };
  return {
    workerMaxTurns: read("SCUTTLE_WORKER_MAX_TURNS", DEFAULT_CREW_LIMITS.workerMaxTurns, MAX_STEPS),
    workerMaxCostUsd: read(
      "SCUTTLE_WORKER_MAX_COST_USD",
      DEFAULT_CREW_LIMITS.workerMaxCostUsd,
      MAX_DOLLARS,
    ),
    crewMaxCostUsd: read(
      "SCUTTLE_CREW_MAX_COST_USD",
      DEFAULT_CREW_LIMITS.crewMaxCostUsd,
      MAX_DOLLARS,
    ),
    maxReviewRounds: read(
      "SCUTTLE_MAX_REVIEW_ROUNDS",
      DEFAULT_CREW_LIMITS.maxReviewRounds,
      MAX_ROUNDS,
    ),
  };
};

export const activeLimits = (limits: ServerLimits, crew: CrewLimits): ActiveLimits => ({
  maxActiveWorkers: limits.maxActiveWorkers,
  maxTurnMinutes: limits.maxTurnMs === null ? null : limits.maxTurnMs / MINUTE_MS,
  ...crew,
});
