import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

export interface KeyedCache<A, E> {
  readonly get: (key: string, load: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  readonly invalidateAll: Effect.Effect<void>;
}

interface Entry<A> {
  readonly value: A;
  readonly at: number;
}

interface Flight<A, E> {
  readonly epoch: number;
  readonly done: Deferred.Deferred<A, E>;
}

export const makeKeyedCache = <A, E>(options: {
  readonly ttlMs: number;
  readonly capacity: number;
}): Effect.Effect<KeyedCache<A, E>> =>
  Effect.sync(() => {
    const entries = new Map<string, Entry<A>>();
    const flights = new Map<string, Flight<A, E>>();
    let epoch = 0;

    const store = (key: string, value: A, at: number): void => {
      entries.delete(key);
      entries.set(key, { value, at });
      while (entries.size > options.capacity) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    };

    const get = (key: string, load: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const cached = entries.get(key);
        if (cached !== undefined) {
          if (now - cached.at < options.ttlMs) {
            entries.delete(key);
            entries.set(key, cached);
            return cached.value;
          }
          entries.delete(key);
        }

        const existing = flights.get(key);
        if (existing !== undefined && existing.epoch === epoch) {
          return yield* Deferred.await(existing.done);
        }

        const done = Deferred.makeUnsafe<A, E>();
        const flight: Flight<A, E> = { epoch, done };
        flights.set(key, flight);
        const startedEpoch = epoch;

        yield* Effect.forkDetach(
          load.pipe(
            Effect.exit,
            Effect.flatMap((exit) =>
              Effect.gen(function* () {
                if (flights.get(key) === flight) flights.delete(key);
                if (exit._tag === "Success" && startedEpoch === epoch) {
                  const at = yield* Clock.currentTimeMillis;
                  store(key, exit.value, at);
                }
                yield* Deferred.done(done, exit);
              }),
            ),
          ),
        );

        return yield* Deferred.await(done);
      });

    const invalidateAll = Effect.sync(() => {
      epoch += 1;
      entries.clear();
      flights.clear();
    });

    return { get, invalidateAll };
  });
