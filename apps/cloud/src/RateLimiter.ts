import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "./clock.ts";
import { NotFound, RateLimited } from "./errors.ts";

const MINUTE = 60_000;

const RATE_LIMITS = {
  pairStart: { limit: 10, windowMs: MINUTE },
  deviceStart: { limit: 10, windowMs: MINUTE },
  pairPoll: { limit: 60, windowMs: MINUTE },
  devicePoll: { limit: 60, windowMs: MINUTE },
  telemetry: { limit: 120, windowMs: MINUTE },
  newInstalls: { limit: 5, windowMs: 60 * MINUTE },
  newAccounts: { limit: 10, windowMs: 60 * MINUTE },
  passwordSignUp: { limit: 5, windowMs: MINUTE },
  passwordSignIn: { limit: 10, windowMs: MINUTE },
  passwordFailures: { limit: 10, windowMs: 10 * MINUTE },
  approveFailures: { limit: 10, windowMs: 10 * MINUTE },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

/** Keys tracked per bucket; past this the oldest window is dropped, so memory stays bounded. */
export const MAX_KEYS_PER_BUCKET = 50_000;

interface Window {
  readonly startedAt: number;
  count: number;
}

/**
 * Fixed-window counters held only in memory. Keys carry client IPs and user ids, so they are
 * never written to disk or logs and vanish on restart.
 */
export class RateLimiter extends Context.Service<
  RateLimiter,
  {
    /** Counts one hit and answers whether it stayed within the limit. */
    readonly take: (bucket: RateLimitBucket, key: string) => Effect.Effect<boolean>;
    readonly isExhausted: (bucket: RateLimitBucket, key: string) => Effect.Effect<boolean>;
    readonly record: (bucket: RateLimitBucket, key: string) => Effect.Effect<void>;
  }
>()("scuttle/cloud/RateLimiter") {}

/**
 * One Map per bucket, in window start order: a fresh window is re-inserted at the end, so the
 * first entries are always the oldest. Each new window drops the ended ones from the front and,
 * at the cap, the oldest live one, so ended windows never pile up.
 */
export const makeRateLimiter = (
  now: () => number,
  maxKeysPerBucket = MAX_KEYS_PER_BUCKET,
): (typeof RateLimiter)["Service"] => {
  const buckets = new Map<RateLimitBucket, Map<string, Window>>();

  const windowsOf = (bucket: RateLimitBucket) => {
    const existing = buckets.get(bucket);
    if (existing !== undefined) return existing;

    const created = new Map<string, Window>();
    buckets.set(bucket, created);

    return created;
  };

  const live = (bucket: RateLimitBucket, key: string): Window | null => {
    const window = windowsOf(bucket).get(key);
    if (window === undefined) return null;

    return now() - window.startedAt < RATE_LIMITS[bucket].windowMs ? window : null;
  };

  const hit = (bucket: RateLimitBucket, key: string): Window => {
    const current = live(bucket, key);
    if (current !== null) {
      current.count += 1;

      return current;
    }

    const windows = windowsOf(bucket);
    const startedAt = now();
    windows.delete(key);
    for (const [oldestKey, oldest] of windows) {
      const expired = startedAt - oldest.startedAt >= RATE_LIMITS[bucket].windowMs;
      if (!expired && windows.size < maxKeysPerBucket) break;
      windows.delete(oldestKey);
    }
    const fresh: Window = { startedAt, count: 1 };
    windows.set(key, fresh);

    return fresh;
  };

  return RateLimiter.of({
    take: (bucket, key) => Effect.sync(() => hit(bucket, key).count <= RATE_LIMITS[bucket].limit),
    isExhausted: (bucket, key) =>
      Effect.sync(() => (live(bucket, key)?.count ?? 0) >= RATE_LIMITS[bucket].limit),
    record: (bucket, key) =>
      Effect.sync(() => {
        hit(bucket, key);
      }),
  });
};

export const layer = Layer.effect(
  RateLimiter,
  Effect.gen(function* () {
    const clock = yield* Clock;

    return makeRateLimiter(clock.now);
  }),
);

const tooManyApprovals = new RateLimited({
  message: "Too many wrong codes. Wait 10 minutes, then check the code and try again.",
});

/** Refuses once a caller's wrong codes reach the limit, and counts each `NotFound` against it. */
export const guardFailedApprovals = <A, E>(
  limiter: (typeof RateLimiter)["Service"],
  keys: ReadonlyArray<string>,
  attempt: Effect.Effect<A, E | NotFound>,
): Effect.Effect<A, E | NotFound | RateLimited> =>
  Effect.gen(function* () {
    for (const key of keys) {
      if (yield* limiter.isExhausted("approveFailures", key)) return yield* tooManyApprovals;
    }

    return yield* attempt.pipe(
      Effect.tapError((error) =>
        error instanceof NotFound
          ? Effect.forEach(keys, (key) => limiter.record("approveFailures", key), { discard: true })
          : Effect.void,
      ),
    );
  });
