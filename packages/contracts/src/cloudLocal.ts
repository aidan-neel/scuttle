import * as Schema from "effect/Schema";
import {
  AccountEmail,
  AccountPassword,
  ChangePasswordRequest,
  CloudUser,
  CloudUserId,
  ExistingPassword,
  PairingCode,
  SettingsSnapshot,
  SyncedSettings,
  UpdateProfileRequest,
} from "./cloud.ts";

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
