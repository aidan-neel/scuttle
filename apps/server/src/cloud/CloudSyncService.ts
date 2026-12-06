import {
  type CloudSignInPoll,
  type CloudSignInStart,
  type CloudStatus,
  DeviceStartResponse,
  DevicePollResponse,
  EnvironmentList,
  normalizePairingCode,
  type PairApproveRequest,
  PairApproveResponse,
  SettingsConflict,
  SettingsSnapshot,
  type SyncSettingsInput,
  type SyncSettingsResult,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { type CloudError, CloudRequestError, CloudSignedOutError } from "./cloudErrors.ts";
import { type CloudState, CloudStateStore } from "./cloudStateStore.ts";
import { INVALID_CLOUD_URL_MESSAGE, normalizeCloudUrl } from "./cloudUrl.ts";
import { decideSync } from "./settingsSyncDecision.ts";

const INVALID_PAIRING_CODE_MESSAGE =
  "Enter the 8-character code scuttle pair printed, like K7QD-3MXH.";

export interface CloudSyncServiceOptions {
  readonly fetch?: CloudFetch | undefined;
  readonly now?: () => Date;
}

export class CloudSyncService extends Context.Service<
  CloudSyncService,
  {
    readonly status: () => Effect.Effect<CloudStatus>;
    readonly setCloudUrl: (url: string) => Effect.Effect<CloudStatus, CloudError>;
    readonly setTelemetryEnabled: (enabled: boolean) => Effect.Effect<CloudStatus, CloudError>;
    readonly startSignIn: () => Effect.Effect<CloudSignInStart, CloudError>;
    readonly pollSignIn: () => Effect.Effect<CloudSignInPoll, CloudError>;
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
  }
>()("scuttle/server/CloudSyncService") {}

const withoutSession = (state: CloudState): CloudState => {
  const { session: _session, ...rest } = state;

  return { ...rest, sync: { version: null, lastSyncedAt: null } };
};

export const layer = (options: CloudSyncServiceOptions = {}) =>
  Layer.effect(
    CloudSyncService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const store = yield* CloudStateStore;
      const client = makeCloudClient(options.fetch ?? ((input, init) => fetch(input, init)));
      const now = options.now ?? (() => new Date());
      let pendingSignIn: { readonly deviceCode: string; readonly baseUrl: string } | null = null;

      const cloudUrl = () => store.get().cloudUrl ?? config.cloud.url;

      const status = Effect.fn("CloudSyncService.status")(() =>
        Effect.sync(() => {
          const state = store.get();
          const blockedBy = config.cloud.telemetryBlockedBy;

          return {
            cloudUrl: cloudUrl(),
            account: state.session
              ? {
                  kind: "signed-in" as const,
                  user: state.session.user,
                  signedInAt: state.session.signedInAt,
                }
              : { kind: "signed-out" as const },
            sync: state.sync,
            telemetry: { enabled: blockedBy === null && state.telemetry.enabled, blockedBy },
          } satisfies CloudStatus;
        }),
      );

      const clearSession = (token: string) =>
        store.update((state) => (state.session?.token === token ? withoutSession(state) : state));

      const authed = <A>(
        run: (auth: {
          readonly baseUrl: string;
          readonly token: string;
        }) => Effect.Effect<A, CloudError>,
      ) =>
        Effect.gen(function* () {
          const session = store.get().session;
          if (!session) return yield* Effect.fail(new CloudSignedOutError());

          return yield* run({ baseUrl: cloudUrl(), token: session.token }).pipe(
            Effect.tapError((error) =>
              error._tag === "CloudSignedOutError" ? clearSession(session.token) : Effect.void,
            ),
          );
        });

      const logoutBestEffort = (baseUrl: string, token: string) =>
        client
          .requestEmpty({ baseUrl, method: "POST", path: "/v1/auth/logout", token })
          .pipe(Effect.ignore);

      const recordSync = (version: number) =>
        store.update((state) => ({
          ...state,
          sync: { version, lastSyncedAt: now().toISOString() },
        }));

      const setCloudUrl = Effect.fn("CloudSyncService.setCloudUrl")(function* (input: string) {
        const next = normalizeCloudUrl(input);
        if (next === null) {
          return yield* Effect.fail(
            new CloudRequestError({ status: 400, detail: INVALID_CLOUD_URL_MESSAGE }),
          );
        }

        const previous = cloudUrl();
        if (next !== previous) {
          const session = store.get().session;
          if (session) yield* logoutBestEffort(previous, session.token);
          pendingSignIn = null;
          yield* store.update((state) => ({ ...withoutSession(state), cloudUrl: next }));
        }

        return yield* status();
      });

      const setTelemetryEnabled = Effect.fn("CloudSyncService.setTelemetryEnabled")(function* (
        enabled: boolean,
      ) {
        yield* store.update((state) => ({ ...state, telemetry: { enabled } }));

        return yield* status();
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
        if (reply.status === "pending") return reply satisfies CloudSignInPoll;
        pendingSignIn = null;
        if (reply.status === "expired") return reply satisfies CloudSignInPoll;

        yield* store.update((state) => ({
          ...state,
          session: { token: reply.sessionToken, user: reply.user, signedInAt: now().toISOString() },
          sync: { version: null, lastSyncedAt: null },
        }));

        return { status: "signed-in", cloud: yield* status() } satisfies CloudSignInPoll;
      });

      const signOut = Effect.fn("CloudSyncService.signOut")(function* () {
        const session = store.get().session;
        if (!session) return;
        yield* logoutBestEffort(cloudUrl(), session.token);
        yield* clearSession(session.token);
      });

      const deleteAccount = Effect.fn("CloudSyncService.deleteAccount")(function* () {
        const token = store.get().session?.token;
        yield* authed(({ baseUrl, token: bearer }) =>
          client.requestEmpty({ baseUrl, method: "DELETE", path: "/v1/account", token: bearer }),
        );
        if (token !== undefined) yield* clearSession(token);
      });

      const syncSettings = Effect.fn("CloudSyncService.syncSettings")(function* (
        input: SyncSettingsInput,
      ) {
        const result = yield* authed(({ baseUrl, token }) =>
          Effect.gen(function* () {
            const remote = yield* client.request(
              { baseUrl, method: "GET", path: "/v1/settings", token },
              SettingsSnapshot,
            );
            const decision = decideSync(input.local, input.lastKnownVersion, remote);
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
        yield* recordSync(result.snapshot.version);

        return result satisfies SyncSettingsResult;
      });

      const listEnvironments = Effect.fn("CloudSyncService.listEnvironments")(function* () {
        return yield* authed(({ baseUrl, token }) =>
          client.request(
            { baseUrl, method: "GET", path: "/v1/environments", token },
            EnvironmentList,
          ),
        );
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

        return yield* authed(({ baseUrl, token }) =>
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
      });

      return CloudSyncService.of({
        status,
        setCloudUrl,
        setTelemetryEnabled,
        startSignIn,
        pollSignIn,
        signOut,
        deleteAccount,
        syncSettings,
        listEnvironments,
        approvePairing,
        removeEnvironment,
      });
    }),
  );
