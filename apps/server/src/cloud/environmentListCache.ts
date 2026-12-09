import type { EnvironmentList } from "@scuttle/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { CloudError } from "./cloudErrors.ts";

const TTL_MS = 15_000;

interface Flight {
  readonly token: string;
  readonly done: Deferred.Deferred<EnvironmentList, CloudError>;
}

/**
 * Serves the linked-machine list from a short cache and joins concurrent callers onto one request.
 * The entry belongs to one session token and drops on `forget`, so a sign-out, an account change, or
 * a machine added or removed never shows a stale list.
 */
export const makeEnvironmentListCache = (options: {
  readonly request: Effect.Effect<EnvironmentList, CloudError>;
  readonly activeToken: () => string | null;
  readonly now: () => Date;
}) => {
  let cached: {
    readonly token: string;
    readonly at: number;
    readonly list: EnvironmentList;
  } | null = null;
  let flight: Flight | null = null;
  let epoch = 0;

  const forget = () => {
    epoch += 1;
    cached = null;
    flight = null;
  };

  const startFlight = (token: string) => {
    const started: Flight = { token, done: Deferred.makeUnsafe() };
    const startedEpoch = epoch;
    flight = started;

    return Effect.forkDetach(
      options.request.pipe(
        Effect.exit,
        Effect.flatMap((exit) => {
          if (flight === started) flight = null;
          if (exit._tag === "Success" && startedEpoch === epoch) {
            cached = { token, at: options.now().getTime(), list: exit.value };
          }

          return Deferred.done(started.done, exit);
        }),
      ),
    ).pipe(Effect.as(started));
  };

  const list = Effect.suspend(() => {
    const token = options.activeToken();
    if (token === null) return options.request;
    if (cached?.token === token && options.now().getTime() - cached.at < TTL_MS) {
      return Effect.succeed(cached.list);
    }
    const joined = flight?.token === token ? Effect.succeed(flight) : startFlight(token);

    return joined.pipe(Effect.flatMap((current) => Deferred.await(current.done)));
  });

  return { list, forget };
};
