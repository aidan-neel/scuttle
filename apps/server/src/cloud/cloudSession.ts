import * as Effect from "effect/Effect";
import { type CloudError, CloudSignedOutError } from "./cloudErrors.ts";
import type { CloudState, CloudStateStore } from "./cloudStateStore.ts";

export interface CloudAuth {
  readonly baseUrl: string;
  readonly token: string;
}

export const withoutSession = (state: CloudState): CloudState => {
  const { session: _session, ...rest } = state;

  return { ...rest, sync: { ...rest.sync, version: null, lastSyncedAt: null } };
};

/** A session counts only against the cloud that issued it, so its bearer never goes elsewhere. */
export const makeCloudSession = (store: CloudStateStore["Service"], cloudUrl: () => string) => {
  const activeSession = () => {
    const { session } = store.get();

    return session !== undefined && session.issuer === cloudUrl() ? session : null;
  };

  const clearSession = Effect.fn("CloudSession.clearSession")(function* (token: string) {
    const session = activeSession();
    if (session?.token !== token) return store.get();

    yield* store.cleanupSession(session);

    return yield* store.update((state) =>
      state.session?.token === token ? withoutSession(state) : state,
    );
  });

  /** Runs `run` with the signed-in bearer and forgets the session when Scuttle Connect rejects it. */
  const authed = <A>(run: (auth: CloudAuth) => Effect.Effect<A, CloudError>) =>
    Effect.gen(function* () {
      const session = activeSession();
      if (!session) return yield* Effect.fail(new CloudSignedOutError());

      return yield* run({ baseUrl: session.issuer, token: session.token }).pipe(
        Effect.tapError((error) =>
          error._tag === "CloudSignedOutError" ? clearSession(session.token) : Effect.void,
        ),
      );
    });

  return { activeSession, clearSession, authed };
};
