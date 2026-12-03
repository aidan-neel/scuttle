import { RATE_LIMIT_DETAIL } from "./githubApi.ts";
import type { SyncPatch, SyncRecord } from "./syncStore.ts";
import type { RunResult, SyncFailure } from "./syncRun.ts";

const MIN = 60_000;
const LOGIN_RECHECK_MS = 2 * MIN;
const MORE_PAGES_DELAY_MS = 3_000;
const MAX_BACKOFF_MS = 30 * MIN;
const BASE_BACKOFF_MS = MIN;
const RATE_SPREAD_MS = 15_000;

export interface Clock {
  readonly at: number;
  readonly random: () => number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export const jitter = (ms: number, random: () => number): number =>
  Math.round(ms * (0.85 + random() * 0.3));

const spread = (random: () => number): number => Math.round(random() * RATE_SPREAD_MS);

export const successPatch = (
  rec: SyncRecord,
  result: RunResult,
  intervalMs: number,
  clock: Clock,
): SyncPatch => {
  const interval = result.complete ? jitter(intervalMs, clock.random) : MORE_PAGES_DELAY_MS;
  return {
    statusKind: rec.fullDone ? "synced" : "importing",
    statusDetail: null,
    statusCode: null,
    lastSyncedAt: result.complete ? iso(clock.at) : rec.lastSyncedAt,
    consecutiveFailures: 0,
    nextAttemptAt: iso(Math.max(clock.at + interval, result.pauseUntilMs ?? 0)),
    ratePauseUntil: result.pauseUntilMs === null ? null : iso(result.pauseUntilMs),
  };
};

export const failurePatch = (rec: SyncRecord, failure: SyncFailure, clock: Clock): SyncPatch => {
  if (failure.loginExpired) {
    return {
      statusKind: "waiting-login",
      statusDetail: failure.detail,
      statusCode: null,
      nextAttemptAt: iso(clock.at + jitter(LOGIN_RECHECK_MS, clock.random)),
    };
  }
  const failures = rec.consecutiveFailures + 1;
  const backoff = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (failures - 1));
  const retryAt =
    failure.retryAtMs !== null
      ? failure.retryAtMs + spread(clock.random)
      : clock.at + jitter(backoff, clock.random);
  return {
    statusKind: "error",
    statusCode: failure.code,
    statusDetail: failure.detail,
    consecutiveFailures: failures,
    nextAttemptAt: iso(retryAt),
    ratePauseUntil: failure.code === "rate-limited" ? iso(retryAt) : null,
  };
};

// The pause stays on the project GitHub answered, so deferred projects never extend it.
export const deferredPatch = (pausedUntil: string, random: () => number): SyncPatch => ({
  statusKind: "error",
  statusCode: "rate-limited",
  statusDetail: RATE_LIMIT_DETAIL,
  nextAttemptAt: iso(Date.parse(pausedUntil) + spread(random)),
});
