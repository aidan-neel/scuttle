import {
  type ChangePasswordInput,
  CloudSignInPoll,
  CloudSignInStart,
  CloudStatus,
  EnvironmentList,
  PairApproveResponse,
  type PairApproveRequest,
  type PasswordSignInInput,
  type SyncSettingsInput,
  SyncSettingsResult,
  type UpdateProfileInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  lazyDecode,
  patchJson,
  postJson,
  putJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

const decodeCloudStatus = lazyDecode(CloudStatus);
const decodeSignInStart = lazyDecode(CloudSignInStart);
const decodeSignInPoll = lazyDecode(CloudSignInPoll);
const decodeSyncResult = lazyDecode(SyncSettingsResult);
const decodeEnvironmentList = lazyDecode(EnvironmentList);
const decodePairApprove = lazyDecode(PairApproveResponse);

export interface ScuttleCloudApi {
  readonly getStatus: () => Promise<CloudStatus>;
  readonly setTelemetryEnabled: (enabled: boolean) => Promise<CloudStatus>;
  readonly setSettingsSyncEnabled: (enabled: boolean) => Promise<CloudStatus>;
  readonly startSignIn: () => Promise<CloudSignInStart>;
  readonly pollSignIn: () => Promise<CloudSignInPoll>;
  readonly signInWithPassword: (input: PasswordSignInInput) => Promise<CloudStatus>;
  readonly updateProfile: (input: UpdateProfileInput) => Promise<CloudStatus>;
  readonly changePassword: (input: ChangePasswordInput) => Promise<CloudStatus>;
  readonly signOut: () => Promise<void>;
  readonly deleteAccount: () => Promise<void>;
  readonly syncSettings: (input: SyncSettingsInput) => Promise<SyncSettingsResult>;
  readonly listEnvironments: () => Promise<EnvironmentList>;
  readonly approvePairing: (input: PairApproveRequest) => Promise<PairApproveResponse>;
  readonly removeEnvironment: (environmentId: string) => Promise<void>;
}

export const createScuttleCloudApi = (baseUrl?: string): ScuttleCloudApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  const empty = (path: string, init: RequestInit) =>
    Effect.runPromise(requestVoid(baseUrl, path, init));

  return {
    getStatus: () => json("/api/cloud/status", undefined, decodeCloudStatus),
    setTelemetryEnabled: (enabled) =>
      json("/api/cloud/telemetry", putJson({ enabled }), decodeCloudStatus),
    setSettingsSyncEnabled: (enabled) =>
      json("/api/cloud/sync", putJson({ enabled }), decodeCloudStatus),
    startSignIn: () => json("/api/cloud/signin/start", postJson(), decodeSignInStart),
    pollSignIn: () => json("/api/cloud/signin/poll", postJson(), decodeSignInPoll),
    signInWithPassword: (input) =>
      json("/api/cloud/signin/password", postJson(input), decodeCloudStatus),
    updateProfile: (input) => json("/api/cloud/profile", patchJson(input), decodeCloudStatus),
    changePassword: (input) =>
      json("/api/cloud/password/change", postJson(input), decodeCloudStatus),
    signOut: () => empty("/api/cloud/signout", postJson()),
    deleteAccount: () => empty("/api/cloud/account", { method: "DELETE" }),
    syncSettings: (input) => json("/api/cloud/settings/sync", postJson(input), decodeSyncResult),
    listEnvironments: () => json("/api/cloud/environments", undefined, decodeEnvironmentList),
    approvePairing: (input) => json("/api/cloud/pair/approve", postJson(input), decodePairApprove),
    removeEnvironment: (environmentId) =>
      empty(`/api/cloud/environments/${encodeURIComponent(environmentId)}`, { method: "DELETE" }),
  };
};
