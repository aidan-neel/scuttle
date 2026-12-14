import { AuthMeResponse, type CloudUser } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { CloudClient } from "./cloudClient.ts";
import type { makeCloudSession } from "./cloudSession.ts";
import type { CloudState, CloudStateStore } from "./cloudStateStore.ts";
import type { makeLocalEnvironment } from "./localEnvironmentAutoPair.ts";

export const makeSessionLifecycle = (
  store: CloudStateStore["Service"],
  client: CloudClient,
  { activeSession, authed, clearSession }: ReturnType<typeof makeCloudSession>,
  local: ReturnType<typeof makeLocalEnvironment>,
  now: () => Date,
  forgetEnvironments: () => void,
  scope: Scope.Scope,
) => {
  const lock = Semaphore.makeUnsafe(1);
  const transitions = Semaphore.makeUnsafe(1);
  let stopRegistration = Latch.makeUnsafe();

  const logoutBestEffort = (baseUrl: string, token: string) =>
    client
      .requestEmpty({ baseUrl, method: "POST", path: "/v1/auth/logout", token })
      .pipe(Effect.ignore);

  const refreshAccountHash = (token: string) =>
    authed(({ baseUrl, token: bearer }) =>
      client.request(
        { baseUrl, method: "GET", path: "/v1/auth/me", token: bearer },
        AuthMeResponse,
      ),
    ).pipe(
      Effect.flatMap((me) =>
        store.update((state) =>
          state.session?.token === token
            ? {
                ...state,
                session: { ...state.session, accountHash: me.accountHash },
              }
            : state,
        ),
      ),
      Effect.ignore,
    );

  const transition = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      stopRegistration.openUnsafe();

      return yield* effect.pipe(lock.withPermit);
    }).pipe(transitions.withPermit);

  const register = (
    session: NonNullable<CloudState["session"]>,
    fresh: boolean,
    stop: Latch.Latch,
  ) => {
    const run = { fresh, observedCredsId: null, pendingRollbackId: null };
    const attempt = (initialAttempt: boolean) =>
      Effect.gen(function* () {
        if (stop.isOpen() || activeSession()?.token !== session.token) return false;

        return yield* local.register(session, run, initialAttempt);
      }).pipe(lock.withPermit);

    return Effect.gen(function* () {
      yield* Effect.void.pipe(transitions.withPermit);
      if (!(yield* attempt(true))) return;
      for (const delay of local.startupRetryMs) {
        yield* Effect.sleep(delay);
        if (!(yield* attempt(false))) return;
      }
    }).pipe(Effect.raceFirst(stop.await));
  };

  const storeSession = (baseUrl: string, token: string, user: CloudUser) =>
    Effect.gen(function* () {
      forgetEnvironments();
      const replaced = activeSession();
      yield* store.update((state) => ({
        ...state,
        session: {
          token,
          issuer: baseUrl,
          user,
          signedInAt: now().toISOString(),
          accountHash: null,
        },
        sync: { ...state.sync, version: null, lastSyncedAt: null },
      }));
      stopRegistration = Latch.makeUnsafe();

      if (replaced !== null && replaced.token !== token) {
        if (replaced.user.id !== user.id) yield* local.remove(replaced, { kind: "signOut" });
        yield* logoutBestEffort(replaced.issuer, replaced.token);
      }
      yield* refreshAccountHash(token);
      const current = activeSession();
      if (current?.token === token) {
        yield* register(current, true, stopRegistration).pipe(Effect.forkIn(scope));
      }
    }).pipe(transition);

  const initial = activeSession();
  const startupStop = stopRegistration;
  const startup = Effect.gen(function* () {
    if (!initial || startupStop.isOpen() || activeSession()?.token !== initial.token) return;

    yield* refreshAccountHash(initial.token).pipe(lock.withPermit);
    yield* register(initial, false, startupStop);
  });

  const signOut = Effect.fn("CloudSyncService.signOut")(function* () {
    const session = activeSession();
    forgetEnvironments();
    if (!session) return;
    yield* local.remove(session, { kind: "signOut" });
    yield* logoutBestEffort(session.issuer, session.token);
    yield* clearSession(session.token);
  }, transition);

  const deleteAccount = Effect.fn("CloudSyncService.deleteAccount")(function* () {
    const session = activeSession();
    forgetEnvironments();
    yield* authed(({ baseUrl, token }) =>
      client.requestEmpty({ baseUrl, method: "DELETE", path: "/v1/account", token }),
    );
    if (!session) return;
    yield* local.remove(session, { kind: "deleteAccount" });
    yield* clearSession(session.token);
  }, transition);

  const removeEnvironment = Effect.fn("CloudSyncService.removeEnvironment")(function* (id: string) {
    const session = activeSession();
    yield* authed(({ baseUrl, token }) =>
      client.requestEmpty({
        baseUrl,
        method: "DELETE",
        path: `/v1/environments/${encodeURIComponent(id)}`,
        token,
      }),
    );
    forgetEnvironments();
    if (session && (yield* local.remove(session, { kind: "removed", id }))) {
      stopRegistration.openUnsafe();
    }
  }, lock.withPermit);

  return { startup, storeSession, signOut, deleteAccount, removeEnvironment };
};
