import { cpus, totalmem } from "node:os";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export interface ServerLimits {
  /** Delegated workers that can be active at once, across every project. Null means no limit. */
  readonly maxActiveWorkers: number | null;
  /** Working time one turn can use. Null means no limit. */
  readonly maxTurnMs: number | null;
}

export const defaultWorkerLimit = (cores = cpus().length, bytes = totalmem()) =>
  Math.max(2, Math.min(6, Math.floor(cores / 4), Math.floor(bytes / (6 * 1024 ** 3))));
const DEFAULT_MAX_ACTIVE_WORKERS = defaultWorkerLimit();
const DEFAULT_MAX_TURN_MINUTES = 240;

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
