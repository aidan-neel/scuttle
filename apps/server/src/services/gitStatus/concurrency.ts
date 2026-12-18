import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

export const GIT_SUBPROCESS_CONCURRENCY = 6;

export interface SubprocessGate {
  readonly limit: number;
  readonly run: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

export const makeSubprocessGate = (limit: number): SubprocessGate => {
  const permits = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1;
  const semaphore = Semaphore.makeUnsafe(permits);
  return {
    limit: permits,
    run: (effect) => semaphore.withPermit(effect),
  };
};

export const gitSubprocessGate = makeSubprocessGate(GIT_SUBPROCESS_CONCURRENCY);
