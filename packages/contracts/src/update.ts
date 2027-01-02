import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ProviderKind, ProviderSnapshot } from "./provider.ts";

const DesktopUpdateStatus = Schema.Literals([
  "idle",
  "checking",
  "up-to-date",
  "available",
  "downloading",
  "ready",
  "applying",
  "unsupported",
  "error",
]);

export const DesktopUpdateTrack = Schema.Literals(["stable", "beta", "nightly"]);
export type DesktopUpdateTrack = typeof DesktopUpdateTrack.Type;

export const DesktopUpdateState = Schema.Struct({
  status: DesktopUpdateStatus,
  currentVersion: Schema.String,
  latestVersion: Schema.optionalKey(Schema.String),
  channel: Schema.String,
  canAutoUpdate: Schema.Boolean,
  progress: Schema.optionalKey(Schema.Number),
  releaseUrl: Schema.optionalKey(Schema.String),
  releaseNotes: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  checkedAt: Schema.optionalKey(Schema.String),
});
export type DesktopUpdateState = typeof DesktopUpdateState.Type;

const AppUpdateComponentKind = Schema.Literals(["desktop", "web"]);

const AppUpdateStatusKind = Schema.Literals([
  "up-to-date",
  "available",
  "reload-required",
  "downloading",
  "ready",
  "applying",
  "unsupported",
  "error",
]);

const AppUpdateSource = Schema.Literals([
  "tauri",
  "github-release",
  "git-checkout",
  "web-reload",
  "local",
]);

export const AppUpdateComponentStatus = Schema.Struct({
  component: AppUpdateComponentKind,
  currentVersion: Schema.String,
  latestVersion: Schema.optionalKey(Schema.String),
  channel: Schema.optionalKey(Schema.String),
  status: AppUpdateStatusKind,
  canSelfUpdate: Schema.Boolean,
  source: AppUpdateSource,
  currentBuildId: Schema.optionalKey(Schema.String),
  latestBuildId: Schema.optionalKey(Schema.String),
  commitsBehind: Schema.optionalKey(Schema.Number),
  releaseUrl: Schema.optionalKey(Schema.String),
  releaseNotes: Schema.optionalKey(Schema.String),
  publishedAt: Schema.optionalKey(Schema.String),
  progress: Schema.optionalKey(Schema.Number),
  message: Schema.optionalKey(Schema.String),
  checkedAt: Schema.String,
});
export type AppUpdateComponentStatus = typeof AppUpdateComponentStatus.Type;

const ProviderUpdateStatusKind = Schema.Literals([
  "up-to-date",
  "available",
  "updating",
  "not-installed",
  "manual",
  "unknown",
  "error",
]);

export const ProviderUpdateMethod = Schema.Literals([
  "cli-self-update",
  "npm",
  "bun",
  "pnpm",
  "uv",
  "manual",
]);
export type ProviderUpdateMethod = typeof ProviderUpdateMethod.Type;

export const ProviderUpdateStatus = Schema.Struct({
  providerId: ProviderId,
  providerKind: ProviderKind,
  providerName: Schema.String,
  currentVersion: Schema.optionalKey(Schema.String),
  latestVersion: Schema.optionalKey(Schema.String),
  status: ProviderUpdateStatusKind,
  canSelfUpdate: Schema.Boolean,
  updateMethod: ProviderUpdateMethod,
  updateCommand: Schema.optionalKey(Schema.String),
  releaseUrl: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  checkedAt: Schema.String,
});
export type ProviderUpdateStatus = typeof ProviderUpdateStatus.Type;

/** `blocked` means this server never updates in the background, whatever the user chose. */
export const ProviderAutoUpdate = Schema.Literals(["on", "off", "blocked"]);
export type ProviderAutoUpdate = typeof ProviderAutoUpdate.Type;

export const UpdateSettings = Schema.Struct({ autoUpdateProviders: Schema.Boolean });
export type UpdateSettings = typeof UpdateSettings.Type;

export const UpdateOverview = Schema.Struct({
  web: AppUpdateComponentStatus,
  desktop: AppUpdateComponentStatus,
  providers: Schema.Array(ProviderUpdateStatus),
  /** Absent on servers that can't update provider CLIs in the background. */
  providerAutoUpdate: Schema.optionalKey(ProviderAutoUpdate),
  checkedAt: Schema.String,
});
export type UpdateOverview = typeof UpdateOverview.Type;

export const ApplyUpdateResult = Schema.Struct({
  ok: Schema.Boolean,
  target: Schema.Literals(["web", "provider"]),
  previousVersion: Schema.optionalKey(Schema.String),
  newVersion: Schema.optionalKey(Schema.String),
  reloadRequired: Schema.Boolean,
  message: Schema.String,
  provider: Schema.optionalKey(ProviderSnapshot),
  status: Schema.optionalKey(AppUpdateComponentStatus),
  providerStatus: Schema.optionalKey(ProviderUpdateStatus),
});
export type ApplyUpdateResult = typeof ApplyUpdateResult.Type;
