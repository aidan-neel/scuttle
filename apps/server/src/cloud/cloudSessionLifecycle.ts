import { AuthMeResponse, type CloudUser } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { CloudClient } from "./cloudClient.ts";
import type { makeCloudSession } from "./cloudSession.ts";
import type { CloudStateStore } from "./cloudStateStore.ts";
import type { makeLocalEnvironment } from "./localEnvironmentAutoPair.ts";

export const makeSessionLifecycle = (
  store: CloudStateStore["Service"],
  client: CloudClient,
  { activeSession, authed, clearSession }: ReturnType<typeof makeCloudSession>,
  local: ReturnType<typeof makeLocalEnvironment>,
  now: () => Date,
  forgetEnvironments: () => void,
) => {
  const lock = Semaphore.makeUnsafe(1);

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

  const storeSession = (baseUrl: string, token: string, user: CloudUser) => {
    const previous = store.get().autoPair;

    return Effect.gen(function* () {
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
      if (replaced !== null && replaced.token !== token) {
        yield* logoutBestEffort(replaced.issuer, replaced.token);
      }
      yield* refreshAccountHash(token);
      const current = activeSession();
      if (current?.token === token) yield* local.register(current, true, previous);
    }).pipe(lock.withPermit);
  };

  const initial = activeSession();
  const startup = Effect.gen(function* () {
    if (!initial || activeSession() !== initial) return;
    yield* refreshAccountHash(initial.token);
    yield* local.register(initial, false, store.get().autoPair);
  }).pipe(lock.withPermit);

  const signOut = Effect.fn("CloudSyncService.signOut")(function* () {
    const session = activeSession();
    forgetEnvironments();
    if (!session) return;
    yield* logoutBestEffort(session.issuer, session.token);
    yield* local.remove(session);
    yield* clearSession(session.token);
  }, lock.withPermit);

  const deleteAccount = Effect.fn("CloudSyncService.deleteAccount")(function* () {
    const session = activeSession();
    forgetEnvironments();
    yield* authed(({ baseUrl, token }) =>
      client.requestEmpty({ baseUrl, method: "DELETE", path: "/v1/account", token }),
    );
    if (!session) return;
    yield* local.remove(session);
    yield* clearSession(session.token);
  }, lock.withPermit);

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
    if (session) yield* local.remove(session, id);
  }, lock.withPermit);

  return { startup, storeSession, signOut, deleteAccount, removeEnvironment };
};
