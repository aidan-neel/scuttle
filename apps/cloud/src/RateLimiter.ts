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
  approveFailures: { limit: 10, windowMs: 10 * MINUTE },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

const SWEEP_THRESHOLD = 50_000;

interface Window {
  readonly startedAt: number;
  readonly windowMs: number;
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

export const layer = Layer.effect(
  RateLimiter,
  Effect.gen(function* () {
    const clock = yield* Clock;
    const windows = new Map<string, Window>();

    const sweep = (now: number) => {
      for (const [id, window] of windows) {
        if (now - window.startedAt >= window.windowMs) windows.delete(id);
      }
    };

    const current = (bucket: RateLimitBucket, key: string): Window => {
      const now = clock.now();
      const id = `${bucket}:${key}`;
      const existing = windows.get(id);
      if (existing && now - existing.startedAt < existing.windowMs) return existing;

      if (windows.size >= SWEEP_THRESHOLD) sweep(now);
      const fresh: Window = { startedAt: now, windowMs: RATE_LIMITS[bucket].windowMs, count: 0 };
      windows.set(id, fresh);

      return fresh;
    };

    return RateLimiter.of({
      take: (bucket, key) =>
        Effect.sync(() => {
          const window = current(bucket, key);
          window.count += 1;

          return window.count <= RATE_LIMITS[bucket].limit;
        }),
      isExhausted: (bucket, key) =>
        Effect.sync(() => current(bucket, key).count >= RATE_LIMITS[bucket].limit),
      record: (bucket, key) =>
        Effect.sync(() => {
          current(bucket, key).count += 1;
        }),
    });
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
