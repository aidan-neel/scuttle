import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  AccountEmail,
  AccountPassword,
  ChangePasswordRequest,
  CloudProject,
  CloudUser,
  CloudUserId,
  ExistingPassword,
  PairingCode,
  SettingsSnapshot,
  SyncedSettings,
  UpdateProfileRequest,
} from "./cloud.ts";
import { Project } from "./thread.ts";

/** Shapes the local server's `/api/cloud/*` routes speak to apps/web. */
export const CloudAccountState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("signed-out") }),
  Schema.Struct({ kind: Schema.Literal("signed-in"), user: CloudUser, signedInAt: Schema.String }),
]);
export type CloudAccountState = typeof CloudAccountState.Type;

export const TelemetryBlocker = Schema.Literals(["DO_NOT_TRACK", "SCUTTLE_TELEMETRY"]);
export type TelemetryBlocker = typeof TelemetryBlocker.Type;

export const CloudTelemetryState = Schema.Struct({
  enabled: Schema.Boolean,
  blockedBy: Schema.NullOr(TelemetryBlocker),
});
export type CloudTelemetryState = typeof CloudTelemetryState.Type;

export const CloudSyncState = Schema.Struct({
  enabled: Schema.Boolean,
  version: Schema.NullOr(Schema.Number),
  lastSyncedAt: Schema.NullOr(Schema.String),
});
export type CloudSyncState = typeof CloudSyncState.Type;

export const CloudStatus = Schema.Struct({
  cloudUrl: Schema.String,
  account: CloudAccountState,
  sync: CloudSyncState,
  telemetry: CloudTelemetryState,
});
export type CloudStatus = typeof CloudStatus.Type;

export const UpdateSettingsSyncInput = Schema.Struct({ enabled: Schema.Boolean });
export type UpdateSettingsSyncInput = typeof UpdateSettingsSyncInput.Type;

export const UpdateTelemetryInput = Schema.Struct({ enabled: Schema.Boolean });
export type UpdateTelemetryInput = typeof UpdateTelemetryInput.Type;

export const CloudSignInStart = Schema.Struct({
  userCode: PairingCode,
  verificationUriComplete: Schema.String,
  expiresAt: Schema.String,
  intervalSeconds: Schema.Number,
});
export type CloudSignInStart = typeof CloudSignInStart.Type;

export const CloudSignInPoll = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending"), intervalSeconds: Schema.Number }),
  Schema.Struct({ status: Schema.Literal("signed-in"), cloud: CloudStatus }),
  Schema.Struct({ status: Schema.Literal("expired") }),
]);
export type CloudSignInPoll = typeof CloudSignInPoll.Type;

/**
 * `accountId` is the account the page last saw, so a sync never lands in a different account.
 * `localEdited` says the local settings changed since this machine last synced, so they win.
 */
export const SyncSettingsInput = Schema.Struct({
  accountId: CloudUserId,
  local: SyncedSettings,
  lastKnownVersion: Schema.NullOr(Schema.Number),
  localEdited: Schema.Boolean,
});
export type SyncSettingsInput = typeof SyncSettingsInput.Type;

export const SyncSettingsResult = Schema.Struct({
  action: Schema.Literals(["pulled", "pushed", "unchanged"]),
  snapshot: SettingsSnapshot,
});
export type SyncSettingsResult = typeof SyncSettingsResult.Type;

export const PasswordSignInInput = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal("sign-in"),
    email: AccountEmail,
    password: ExistingPassword,
  }),
  Schema.Struct({
    mode: Schema.Literal("sign-up"),
    email: AccountEmail,
    password: AccountPassword,
    name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  }),
]);
export type PasswordSignInInput = typeof PasswordSignInInput.Type;

export const UpdateProfileInput = UpdateProfileRequest;
export type UpdateProfileInput = typeof UpdateProfileInput.Type;

export const ChangePasswordInput = ChangePasswordRequest;
export type ChangePasswordInput = typeof ChangePasswordInput.Type;

/** A synced project as this machine sees it: already a local project, or ready to install. */
export const CloudProjectEntry = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("installed"),
    project: CloudProject,
    localProjectId: ProjectId,
    localPath: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("available"),
    project: CloudProject,
    suggestedPath: Schema.String,
  }),
]);
export type CloudProjectEntry = typeof CloudProjectEntry.Type;

/** `unsupported` means the Scuttle Connect server predates project sync. */
export const CloudProjectsView = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("signed-out") }),
  Schema.Struct({ kind: Schema.Literal("unsupported"), message: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    entries: Schema.Array(CloudProjectEntry),
    syncedAt: Schema.NullOr(Schema.String),
    autoSync: Schema.Boolean,
  }),
]);
export type CloudProjectsView = typeof CloudProjectsView.Type;

const LocalPathInput = Schema.String.check(Schema.isBetweenLength(1, 4096));

/** `repoUrl` may be any Git remote or `owner/repo`; credentials are stripped before it is stored. */
export const AddCloudProjectRequest = Schema.Struct({
  repoUrl: Schema.String.check(Schema.isBetweenLength(1, 2048)),
  install: Schema.optionalKey(Schema.Boolean),
  sync: Schema.optionalKey(Schema.Boolean),
  destinationDir: Schema.optionalKey(LocalPathInput),
});
export type AddCloudProjectRequest = typeof AddCloudProjectRequest.Type;

const requireOneTarget = Schema.makeFilter(
  (input: { readonly destinationDir?: string; readonly linkExistingPath?: string }) =>
    input.destinationDir === undefined ||
    input.linkExistingPath === undefined ||
    "Send a destination folder to clone into or an existing folder to link, not both.",
);

export const InstallCloudProjectRequest = Schema.Struct({
  destinationDir: Schema.optionalKey(LocalPathInput),
  linkExistingPath: Schema.optionalKey(LocalPathInput),
}).check(requireOneTarget);
export type InstallCloudProjectRequest = typeof InstallCloudProjectRequest.Type;

export const InstallCloudProjectResult = Schema.Struct({
  project: Project,
  cloudProject: CloudProject,
  action: Schema.Literals(["cloned", "linked"]),
});
export type InstallCloudProjectResult = typeof InstallCloudProjectResult.Type;

export const AddCloudProjectResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("added"), cloudProject: CloudProject }),
  Schema.Struct({
    kind: Schema.Literal("installed"),
    project: Project,
    cloudProject: CloudProject,
    action: Schema.Literals(["cloned", "linked"]),
    synced: Schema.Boolean,
  }),
]);
export type AddCloudProjectResult = typeof AddCloudProjectResult.Type;
