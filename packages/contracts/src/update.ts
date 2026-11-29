import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ProviderKind, ProviderSnapshot } from "./provider.ts";

export const DesktopUpdateStatus = Schema.Literals([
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
export type DesktopUpdateStatus = typeof DesktopUpdateStatus.Type;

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

export const AppUpdateComponentKind = Schema.Literals(["desktop", "web"]);
export type AppUpdateComponentKind = typeof AppUpdateComponentKind.Type;

export const AppUpdateStatusKind = Schema.Literals([
  "up-to-date",
  "available",
  "reload-required",
  "downloading",
  "ready",
  "applying",
  "unsupported",
  "error",
]);
export type AppUpdateStatusKind = typeof AppUpdateStatusKind.Type;

export const AppUpdateSource = Schema.Literals([
  "electrobun",
  "github-release",
  "git-checkout",
  "web-reload",
  "local",
]);
export type AppUpdateSource = typeof AppUpdateSource.Type;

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

export const ProviderUpdateStatusKind = Schema.Literals([
  "up-to-date",
  "available",
  "updating",
  "not-installed",
  "manual",
  "unknown",
  "error",
]);
export type ProviderUpdateStatusKind = typeof ProviderUpdateStatusKind.Type;

export const ProviderUpdateMethod = Schema.Literals([
  "cli-self-update",
  "npm",
  "bun",
  "pnpm",
  "acp-registry",
  "manual",
]);
export type ProviderUpdateMethod = typeof ProviderUpdateMethod.Type;

export const ProviderUpdateStatus = Schema.Struct({
  providerId: ProviderId,
  providerKind: ProviderKind,
  providerName: Schema.String,
  acpAgentId: Schema.optionalKey(Schema.String),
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

export const UpdateOverview = Schema.Struct({
  web: AppUpdateComponentStatus,
  desktop: AppUpdateComponentStatus,
  providers: Schema.Array(ProviderUpdateStatus),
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
