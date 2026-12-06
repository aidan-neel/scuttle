import {
  CloudSignInPoll,
  CloudSignInStart,
  CloudStatus,
  EnvironmentList,
  PairApproveResponse,
  type PairApproveRequest,
  type SyncSettingsInput,
  SyncSettingsResult,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, putJson, requestJsonSync, requestVoid } from "./httpHelpers.ts";

const decodeCloudStatus = lazyDecode(CloudStatus);
const decodeSignInStart = lazyDecode(CloudSignInStart);
const decodeSignInPoll = lazyDecode(CloudSignInPoll);
const decodeSyncResult = lazyDecode(SyncSettingsResult);
const decodeEnvironmentList = lazyDecode(EnvironmentList);
const decodePairApprove = lazyDecode(PairApproveResponse);

export interface ScuttleCloudApi {
  readonly getStatus: () => Promise<CloudStatus>;
  readonly setCloudUrl: (cloudUrl: string) => Promise<CloudStatus>;
  readonly setTelemetryEnabled: (enabled: boolean) => Promise<CloudStatus>;
  readonly startSignIn: () => Promise<CloudSignInStart>;
  readonly pollSignIn: () => Promise<CloudSignInPoll>;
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
    setCloudUrl: (cloudUrl) => json("/api/cloud/config", putJson({ cloudUrl }), decodeCloudStatus),
    setTelemetryEnabled: (enabled) =>
      json("/api/cloud/telemetry", putJson({ enabled }), decodeCloudStatus),
    startSignIn: () => json("/api/cloud/signin/start", postJson(), decodeSignInStart),
    pollSignIn: () => json("/api/cloud/signin/poll", postJson(), decodeSignInPoll),
    signOut: () => empty("/api/cloud/signout", postJson()),
    deleteAccount: () => empty("/api/cloud/account", { method: "DELETE" }),
    syncSettings: (input) => json("/api/cloud/settings/sync", postJson(input), decodeSyncResult),
    listEnvironments: () => json("/api/cloud/environments", undefined, decodeEnvironmentList),
    approvePairing: (input) => json("/api/cloud/pair/approve", postJson(input), decodePairApprove),
    removeEnvironment: (environmentId) =>
      empty(`/api/cloud/environments/${encodeURIComponent(environmentId)}`, { method: "DELETE" }),
  };
};
