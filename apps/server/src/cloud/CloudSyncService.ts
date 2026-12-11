import {
  AuthMeResponse,
  type ChangePasswordInput,
  ChangePasswordResponse,
  type CloudSignInPoll,
  type CloudSignInStart,
  type CloudUser,
  type CloudStatus,
  DeviceStartResponse,
  DevicePollResponse,
  EnvironmentList,
  normalizePairingCode,
  type PairApproveRequest,
  PairApproveResponse,
  PasswordAuthResponse,
  RequestEnvironmentUpdateResponse,
  type PasswordSignInInput,
  SettingsConflict,
  SettingsSnapshot,
  type SyncSettingsInput,
  type SyncSettingsResult,
  type UpdateProfileInput,
  UpdateProfileResponse,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { type CloudCall, type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { type CloudError, CloudRequestError } from "./cloudErrors.ts";
import { makeCloudSession, withoutSession } from "./cloudSession.ts";
import { CloudStateStore } from "./cloudStateStore.ts";
import { makeEnvironmentListCache } from "./environmentListCache.ts";
import { decideSync } from "./settingsSyncDecision.ts";

const INVALID_PAIRING_CODE_MESSAGE =
  "Enter the 8-character code scuttle pair printed, like K7QD-3MXH.";

const SIGN_IN_REPLACED_MESSAGE = "A new sign-in started before this one finished. Sign in again.";

const SYNC_DISABLED_MESSAGE = "Turn on settings sync first.";

/** Connect answers 401 for a wrong current password too, so a write checks the session before signing out. */
const WRONG_PASSWORD_MESSAGE = "The current password is incorrect.";

const ACCOUNT_CHANGED_MESSAGE =
  "The signed-in account changed. Settings will sync with the new one.";

export interface CloudSyncServiceOptions {
  readonly fetch?: CloudFetch | undefined;
  readonly now?: (() => Date) | undefined;
}

export class CloudSyncService extends Context.Service<
  CloudSyncService,
  {
    readonly status: () => Effect.Effect<CloudStatus>;
    readonly setSettingsSyncEnabled: (enabled: boolean) => Effect.Effect<CloudStatus, CloudError>;
    readonly setTelemetryEnabled: (enabled: boolean) => Effect.Effect<CloudStatus, CloudError>;
    readonly startSignIn: () => Effect.Effect<CloudSignInStart, CloudError>;
    readonly pollSignIn: () => Effect.Effect<CloudSignInPoll, CloudError>;
    readonly signInWithPassword: (
      input: PasswordSignInInput,
    ) => Effect.Effect<CloudStatus, CloudError>;
    readonly updateProfile: (input: UpdateProfileInput) => Effect.Effect<CloudStatus, CloudError>;
    readonly changePassword: (input: ChangePasswordInput) => Effect.Effect<CloudStatus, CloudError>;
    readonly signOut: () => Effect.Effect<void, CloudError>;
    readonly deleteAccount: () => Effect.Effect<void, CloudError>;
    readonly syncSettings: (
      input: SyncSettingsInput,
    ) => Effect.Effect<SyncSettingsResult, CloudError>;
    readonly listEnvironments: () => Effect.Effect<EnvironmentList, CloudError>;
    readonly approvePairing: (
      input: PairApproveRequest,
    ) => Effect.Effect<PairApproveResponse, CloudError>;
    readonly removeEnvironment: (id: string) => Effect.Effect<void, CloudError>;
    readonly requestEnvironmentUpdate: (
      id: string,
    ) => Effect.Effect<RequestEnvironmentUpdateResponse, CloudError>;
  }
>()("scuttle/server/CloudSyncService") {}

export const layer = (options: CloudSyncServiceOptions = {}) =>
  Layer.effect(
    CloudSyncService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const store = yield* CloudStateStore;
      const client = makeCloudClient(options.fetch ?? ((input, init) => fetch(input, init)));
      const now = options.now ?? (() => new Date());
      let pendingSignIn: { readonly deviceCode: string; readonly baseUrl: string } | null = null;

      const cloudUrl = () => config.cloud.url;
      const { activeSession, clearSession, authed } = makeCloudSession(store, cloudUrl);

      const environmentList = makeEnvironmentListCache({
        request: authed(({ baseUrl, token }) =>
          client.request(
            { baseUrl, method: "GET", path: "/v1/environments", token },
            EnvironmentList,
          ),
        ),
        activeToken: () => activeSession()?.token ?? null,
        now,
      });
      const forgetEnvironments = environmentList.forget;

      if (config.cloud.urlRejectedBy !== null) {
        yield* Effect.logWarning(
          `Ignoring ${config.cloud.urlRejectedBy}: use a full https URL, or http only for this machine. Using ${config.cloud.url}.`,
        );
      }

      if (store.get().session !== undefined && activeSession() === null) {
        yield* store.update(withoutSession).pipe(Effect.ignore);
      }

      const status = Effect.fn("CloudSyncService.status")(() =>
        Effect.sync(() => {
          const state = store.get();
          const session = activeSession();
          const blockedBy = config.cloud.telemetryBlockedBy;

          return {
            cloudUrl: cloudUrl(),
            account: session
              ? { kind: "signed-in" as const, user: session.user, signedInAt: session.signedInAt }
              : { kind: "signed-out" as const },
            sync: state.sync,
            telemetry: { enabled: blockedBy === null && state.telemetry.enabled, blockedBy },
          } satisfies CloudStatus;
        }),
      );

      const logoutBestEffort = (baseUrl: string, token: string) =>
        client
          .requestEmpty({ baseUrl, method: "POST", path: "/v1/auth/logout", token })
          .pipe(Effect.ignore);

      const recordSync = (version: number) =>
        store.update((state) => ({
          ...state,
          sync: { ...state.sync, version, lastSyncedAt: now().toISOString() },
        }));

      const setSettingsSyncEnabled = Effect.fn("CloudSyncService.setSettingsSyncEnabled")(
        function* (enabled: boolean) {
          yield* store.update((state) => ({ ...state, sync: { ...state.sync, enabled } }));

          return yield* status();
        },
      );

      const setTelemetryEnabled = Effect.fn("CloudSyncService.setTelemetryEnabled")(function* (
        enabled: boolean,
      ) {
        yield* store.update((state) => ({ ...state, telemetry: { enabled } }));

        return yield* status();
      });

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
          if (replaced !== null && replaced.token !== token) {
            yield* logoutBestEffort(replaced.issuer, replaced.token);
          }
          yield* refreshAccountHash(token);
        });

      const startSignIn = Effect.fn("CloudSyncService.startSignIn")(function* () {
        const baseUrl = cloudUrl();
        const started = yield* client.request(
          { baseUrl, method: "POST", path: "/v1/auth/device/start" },
          DeviceStartResponse,
        );
        pendingSignIn = { deviceCode: started.deviceCode, baseUrl };

        return {
          userCode: started.userCode,
          verificationUriComplete: started.verificationUriComplete,
          expiresAt: started.expiresAt,
          intervalSeconds: started.intervalSeconds,
        } satisfies CloudSignInStart;
      });

      const pollSignIn = Effect.fn("CloudSyncService.pollSignIn")(function* () {
        const pending = pendingSignIn;
        if (pending === null) {
          return yield* Effect.fail(
            new CloudRequestError({
              status: 400,
              detail: "No sign-in is in progress. Start signing in again.",
            }),
          );
        }

        const reply = yield* client.request(
          {
            baseUrl: pending.baseUrl,
            method: "POST",
            path: "/v1/auth/device/poll",
            body: { deviceCode: pending.deviceCode },
          },
          DevicePollResponse,
        );
        if (pendingSignIn !== pending) {
          return yield* Effect.fail(
            new CloudRequestError({ status: 409, detail: SIGN_IN_REPLACED_MESSAGE }),
          );
        }
        if (reply.status === "pending") return reply satisfies CloudSignInPoll;
        pendingSignIn = null;
        if (reply.status === "expired") return reply satisfies CloudSignInPoll;

        yield* storeSession(pending.baseUrl, reply.sessionToken, reply.user);

        return { status: "signed-in", cloud: yield* status() } satisfies CloudSignInPoll;
      });

      const signInWithPassword = Effect.fn("CloudSyncService.signInWithPassword")(function* (
        input: PasswordSignInInput,
      ) {
        const baseUrl = cloudUrl();
        const call =
          input.mode === "sign-in"
            ? {
                path: "/v1/auth/password/login",
                body: { email: input.email, password: input.password },
              }
            : {
                path: "/v1/auth/password/signup",
                body: {
                  email: input.email,
                  password: input.password,
                  ...(input.name === undefined ? {} : { name: input.name }),
                },
              };
        const reply = yield* client.request(
          { baseUrl, method: "POST", ...call },
          PasswordAuthResponse,
        );
        pendingSignIn = null;
        yield* storeSession(baseUrl, reply.sessionToken, reply.user);

        return yield* status();
      });

      const writeAccount = (
        write: Pick<CloudCall, "method" | "path" | "body">,
        schema: Schema.Decoder<{ readonly user: CloudUser }>,
      ) =>
        authed(({ baseUrl, token }) =>
          client.request({ ...write, baseUrl, token }, schema).pipe(
            Effect.catchTag("CloudSignedOutError", () =>
              client
                .request({ baseUrl, method: "GET", path: "/v1/auth/me", token }, AuthMeResponse)
                .pipe(
                  Effect.andThen(
                    Effect.fail(
                      new CloudRequestError({ status: 403, detail: WRONG_PASSWORD_MESSAGE }),
                    ),
                  ),
                ),
            ),
            Effect.flatMap(({ user }) =>
              store.update((state) =>
                state.session?.token === token
                  ? { ...state, session: { ...state.session, user } }
                  : state,
              ),
            ),
          ),
        ).pipe(Effect.andThen(status()));

      const updateProfile = Effect.fn("CloudSyncService.updateProfile")(function* (
        input: UpdateProfileInput,
      ) {
        return yield* writeAccount(
          { method: "PATCH", path: "/v1/auth/profile", body: input },
          UpdateProfileResponse,
        );
      });

      const changePassword = Effect.fn("CloudSyncService.changePassword")(function* (
        input: ChangePasswordInput,
      ) {
        return yield* writeAccount(
          { method: "POST", path: "/v1/auth/password/change", body: input },
          ChangePasswordResponse,
        );
      });

      const signOut = Effect.fn("CloudSyncService.signOut")(function* () {
        const session = activeSession();
        forgetEnvironments();
        if (!session) return;
        yield* logoutBestEffort(session.issuer, session.token);
        yield* clearSession(session.token);
      });

      const deleteAccount = Effect.fn("CloudSyncService.deleteAccount")(function* () {
        const token = activeSession()?.token;
        forgetEnvironments();
        yield* authed(({ baseUrl, token: bearer }) =>
          client.requestEmpty({ baseUrl, method: "DELETE", path: "/v1/account", token: bearer }),
        );
        if (token !== undefined) yield* clearSession(token);
      });

      const syncSettings = Effect.fn("CloudSyncService.syncSettings")(function* (
        input: SyncSettingsInput,
      ) {
        if (!store.get().sync.enabled) {
          return yield* Effect.fail(
            new CloudRequestError({ status: 409, detail: SYNC_DISABLED_MESSAGE }),
          );
        }
        const session = activeSession();
        if (session !== null && session.user.id !== input.accountId) {
          return yield* Effect.fail(
            new CloudRequestError({ status: 409, detail: ACCOUNT_CHANGED_MESSAGE }),
          );
        }

        const result = yield* authed(({ baseUrl, token }) =>
          Effect.gen(function* () {
            const remote = yield* client.request(
              { baseUrl, method: "GET", path: "/v1/settings", token },
              SettingsSnapshot,
            );
            const decision = decideSync(
              input.local,
              input.lastKnownVersion,
              remote,
              input.localEdited,
            );
            if (decision.kind === "pull") {
              return { action: "pulled", snapshot: decision.snapshot } as const;
            }
            if (decision.kind === "unchanged") {
              return { action: "unchanged", snapshot: decision.snapshot } as const;
            }

            const pushed = yield* client
              .request(
                {
                  baseUrl,
                  method: "PUT",
                  path: "/v1/settings",
                  token,
                  body: { baseVersion: decision.baseVersion, settings: input.local },
                },
                SettingsSnapshot,
              )
              .pipe(
                Effect.map((snapshot) => ({ action: "pushed", snapshot }) as const),
                Effect.catchTag("CloudRequestError", (error) =>
                  error.status === 409
                    ? Schema.decodeUnknownEffect(SettingsConflict)(error.body).pipe(
                        Effect.map(
                          (conflict) => ({ action: "pulled", snapshot: conflict.current }) as const,
                        ),
                        Effect.catch(() => Effect.fail(error)),
                      )
                    : Effect.fail(error),
                ),
              );

            return pushed;
          }),
        );
        if (activeSession()?.token === session?.token) yield* recordSync(result.snapshot.version);

        return result satisfies SyncSettingsResult;
      });

      const listEnvironments = Effect.fn("CloudSyncService.listEnvironments")(function* () {
        return yield* environmentList.list;
      });

      const approvePairing = Effect.fn("CloudSyncService.approvePairing")(function* (
        input: PairApproveRequest,
      ) {
        const code = normalizePairingCode(input.code);
        if (code === null) {
          return yield* Effect.fail(
            new CloudRequestError({ status: 400, detail: INVALID_PAIRING_CODE_MESSAGE }),
          );
        }

        const approved = yield* authed(({ baseUrl, token }) =>
          client.request(
            {
              baseUrl,
              method: "POST",
              path: "/v1/environments/pair/approve",
              token,
              body: { code, ...(input.name === undefined ? {} : { name: input.name }) },
            },
            PairApproveResponse,
          ),
        );
        forgetEnvironments();

        return approved;
      });

      const removeEnvironment = Effect.fn("CloudSyncService.removeEnvironment")(function* (
        id: string,
      ) {
        yield* authed(({ baseUrl, token }) =>
          client.requestEmpty({
            baseUrl,
            method: "DELETE",
            path: `/v1/environments/${encodeURIComponent(id)}`,
            token,
          }),
        );
        forgetEnvironments();
      });

      const requestEnvironmentUpdate = Effect.fn("CloudSyncService.requestEnvironmentUpdate")(
        function* (id: string) {
          const requested = yield* authed(({ baseUrl, token }) =>
            client.request(
              {
                baseUrl,
                method: "POST",
                path: `/v1/environments/${encodeURIComponent(id)}/updates`,
                token,
              },
              RequestEnvironmentUpdateResponse,
            ),
          );
          forgetEnvironments();

          return requested;
        },
      );

      const startupSession = activeSession();
      if (startupSession !== null) {
        yield* refreshAccountHash(startupSession.token).pipe(Effect.forkScoped);
      }

      return CloudSyncService.of({
        status,
        setSettingsSyncEnabled,
        setTelemetryEnabled,
        startSignIn,
        pollSignIn,
        signInWithPassword,
        updateProfile,
        changePassword,
        signOut,
        deleteAccount,
        syncSettings,
        listEnvironments,
        approvePairing,
        removeEnvironment,
        requestEnvironmentUpdate,
      });
    }),
  );
