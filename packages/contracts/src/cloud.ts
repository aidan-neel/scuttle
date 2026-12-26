import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const DEFAULT_CLOUD_URL = "https://api.usescuttle.com";

export const cloudInstallCommand = (cloudUrl: string): string =>
  `curl -fsSL ${cloudUrl.replace(/\/+$/, "")}/install.sh | sh && scuttle pair`;

/** Crockford base32 without 0 and 1, so no character reads as another. */
export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

const PAIRING_CODE_PATTERN = /^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/;

export const PairingCode = Schema.String.check(Schema.isPattern(PAIRING_CODE_PATTERN)).pipe(
  Schema.brand("PairingCode"),
);
export type PairingCode = typeof PairingCode.Type;

/** Accepts `abcd efgh`, `ABCD-EFGH` or `abcdefgh`; returns null when it can't be a code. */
export const normalizePairingCode = (input: string): PairingCode | null => {
  const compact = input.toUpperCase().replace(/[\s-]/g, "");
  const formatted = `${compact.slice(0, 4)}-${compact.slice(4)}`;

  return PAIRING_CODE_PATTERN.test(formatted) ? PairingCode.make(formatted) : null;
};

const Bounded = (max: number) => Schema.String.check(Schema.isBetweenLength(1, max));

const Timestamp = Schema.String.check(Schema.isMaxLength(40));

const Secret = Schema.String.check(Schema.isBetweenLength(16, 200));

export const CloudUserId = Bounded(64).pipe(Schema.brand("CloudUserId"));
export type CloudUserId = typeof CloudUserId.Type;

export const EnvironmentId = Bounded(64).pipe(Schema.brand("EnvironmentId"));
export type EnvironmentId = typeof EnvironmentId.Type;

export const AccountEmail = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
);
export type AccountEmail = typeof AccountEmail.Type;

/** Emails are stored and compared in this form, so `A@x.com` and `a@x.com ` are one account. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const PASSWORD_MIN_LENGTH = 8;

export const PASSWORD_MAX_LENGTH = 128;

export const AccountPassword = Schema.String.check(
  Schema.isBetweenLength(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH),
);

/** Any length up to the cap: a too-short guess must fail like any wrong password. */
export const ExistingPassword = Schema.String.check(Schema.isBetweenLength(1, PASSWORD_MAX_LENGTH));

export const CloudAuthProvider = Schema.Literals(["github", "email"]);
export type CloudAuthProvider = typeof CloudAuthProvider.Type;

/**
 * `provider` and `email` default for users saved before email sign-in existed.
 * `hasPassword` is absent when Scuttle Connect has not said.
 */
export const CloudUser = Schema.Struct({
  id: CloudUserId,
  login: Bounded(100),
  name: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200))),
  avatarUrl: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
  createdAt: Timestamp,
  provider: CloudAuthProvider.pipe(Schema.withDecodingDefaultKey(Effect.succeed("github"))),
  email: Schema.NullOr(AccountEmail).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  hasPassword: Schema.optionalKey(Schema.Boolean),
});
export type CloudUser = typeof CloudUser.Type;

/** HMAC-SHA256 of the account id under a key only Scuttle Connect holds; the only account id telemetry carries. */
export const AccountHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export type AccountHash = typeof AccountHash.Type;

export const AuthMeResponse = Schema.Struct({ user: CloudUser, accountHash: AccountHash });
export type AuthMeResponse = typeof AuthMeResponse.Type;

export const PasswordSignUpRequest = Schema.Struct({
  email: AccountEmail,
  password: AccountPassword,
  name: Schema.optionalKey(Bounded(100)),
});
export type PasswordSignUpRequest = typeof PasswordSignUpRequest.Type;

export const PasswordSignInRequest = Schema.Struct({
  email: AccountEmail,
  password: ExistingPassword,
});
export type PasswordSignInRequest = typeof PasswordSignInRequest.Type;

export const PasswordAuthResponse = Schema.Struct({ sessionToken: Secret, user: CloudUser });
export type PasswordAuthResponse = typeof PasswordAuthResponse.Type;

export const DISPLAY_NAME_MAX_LENGTH = 120;

const requireProfileChange = Schema.makeFilter(
  (input: { readonly displayName?: string | null; readonly email?: string }) =>
    input.displayName !== undefined ||
    input.email !== undefined ||
    "Send a display name or an email to change.",
);

/** A null or empty `displayName` clears the name. */
export const UpdateProfileRequest = Schema.Struct({
  displayName: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(DISPLAY_NAME_MAX_LENGTH))),
  ),
  email: Schema.optionalKey(AccountEmail),
  currentPassword: Schema.optionalKey(ExistingPassword),
}).check(requireProfileChange);
export type UpdateProfileRequest = typeof UpdateProfileRequest.Type;

export const UpdateProfileResponse = Schema.Struct({ user: CloudUser });
export type UpdateProfileResponse = typeof UpdateProfileResponse.Type;

export const ChangePasswordRequest = Schema.Struct({
  currentPassword: Schema.optionalKey(ExistingPassword),
  newPassword: AccountPassword,
});
export type ChangePasswordRequest = typeof ChangePasswordRequest.Type;

export const ChangePasswordResponse = Schema.Struct({ ok: Schema.Literal(true), user: CloudUser });
export type ChangePasswordResponse = typeof ChangePasswordResponse.Type;

export const DeviceStartResponse = Schema.Struct({
  deviceCode: Secret,
  userCode: PairingCode,
  verificationUri: Bounded(500),
  verificationUriComplete: Bounded(600),
  expiresAt: Timestamp,
  intervalSeconds: Schema.Number,
});
export type DeviceStartResponse = typeof DeviceStartResponse.Type;

export const DevicePollRequest = Schema.Struct({ deviceCode: Secret });
export type DevicePollRequest = typeof DevicePollRequest.Type;

export const DevicePollResponse = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending"), intervalSeconds: Schema.Number }),
  Schema.Struct({ status: Schema.Literal("approved"), sessionToken: Secret, user: CloudUser }),
  Schema.Struct({ status: Schema.Literal("expired") }),
]);
export type DevicePollResponse = typeof DevicePollResponse.Type;

export const DeviceApproveRequest = Schema.Struct({ userCode: Bounded(20) });
export type DeviceApproveRequest = typeof DeviceApproveRequest.Type;

export const OsPlatform = Schema.Literals(["darwin", "linux", "win32", "other"]);
export type OsPlatform = typeof OsPlatform.Type;

export const MachineInfo = Schema.Struct({
  name: Bounded(100),
  hostname: Bounded(255),
  os: OsPlatform,
  arch: Bounded(32),
  scuttleVersion: Bounded(40),
  reachability: Schema.optionalKey(Bounded(300)),
});
export type MachineInfo = typeof MachineInfo.Type;

export const PairStartResponse = Schema.Struct({
  code: PairingCode,
  pollSecret: Secret,
  approveUrl: Bounded(600),
  expiresAt: Timestamp,
  intervalSeconds: Schema.Number,
});
export type PairStartResponse = typeof PairStartResponse.Type;

export const PairPollRequest = Schema.Struct({ pollSecret: Secret });
export type PairPollRequest = typeof PairPollRequest.Type;

export const PairPollResponse = Schema.Union([
  Schema.Struct({ status: Schema.Literal("pending"), intervalSeconds: Schema.Number }),
  Schema.Struct({
    status: Schema.Literal("approved"),
    environmentId: EnvironmentId,
    environmentName: Bounded(100),
    machineToken: Secret,
    accountLogin: Bounded(100),
  }),
  Schema.Struct({ status: Schema.Literal("expired") }),
]);
export type PairPollResponse = typeof PairPollResponse.Type;

export const PairApproveRequest = Schema.Struct({
  code: Bounded(20),
  name: Schema.optionalKey(Bounded(100)),
});
export type PairApproveRequest = typeof PairApproveRequest.Type;

/** `idle` is an SSH host that Scuttle connects to when it is used. */
export const EnvironmentStatus = Schema.Literals(["online", "idle", "offline"]);
export type EnvironmentStatus = typeof EnvironmentStatus.Type;

export const LocalServerState = Schema.Literals(["up", "down", "unknown"]);
export type LocalServerState = typeof LocalServerState.Type;

export const EnvironmentUpdateRequestId = Bounded(64).pipe(
  Schema.brand("EnvironmentUpdateRequestId"),
);
export type EnvironmentUpdateRequestId = typeof EnvironmentUpdateRequestId.Type;

/** Where one component stands on a machine. A report leaves out components that are up to date. */
export const EnvironmentUpdateItemState = Schema.Literals([
  "available",
  "updating",
  "updated",
  "restart-required",
  "manual",
  "failed",
]);
export type EnvironmentUpdateItemState = typeof EnvironmentUpdateItemState.Type;

export const EnvironmentUpdateItem = Schema.Struct({
  id: Bounded(64),
  kind: Schema.Literals(["scuttle", "provider"]),
  name: Bounded(100),
  providerKind: Schema.optionalKey(Bounded(32)),
  currentVersion: Schema.optionalKey(Bounded(40)),
  latestVersion: Schema.optionalKey(Bounded(40)),
  state: EnvironmentUpdateItemState,
  message: Schema.optionalKey(Bounded(300)),
});
export type EnvironmentUpdateItem = typeof EnvironmentUpdateItem.Type;

export const EnvironmentUpdateRun = Schema.Struct({
  requestId: EnvironmentUpdateRequestId,
  phase: Schema.Literals(["running", "finished"]),
  startedAt: Timestamp,
  finishedAt: Schema.optionalKey(Timestamp),
});
export type EnvironmentUpdateRun = typeof EnvironmentUpdateRun.Type;

export const MAX_UPDATE_REPORT_ITEMS = 32;

export const EnvironmentUpdateReport = Schema.Struct({
  checkedAt: Timestamp,
  items: Schema.Array(EnvironmentUpdateItem).check(Schema.isMaxLength(MAX_UPDATE_REPORT_ITEMS)),
  run: Schema.optionalKey(EnvironmentUpdateRun),
});
export type EnvironmentUpdateReport = typeof EnvironmentUpdateReport.Type;

/** An "update everything" request. It stays pending until the machine reports a finished run for it. */
export const EnvironmentUpdateRequest = Schema.Struct({
  id: EnvironmentUpdateRequestId,
  requestedAt: Timestamp,
});
export type EnvironmentUpdateRequest = typeof EnvironmentUpdateRequest.Type;

export const RequestEnvironmentUpdateResponse = Schema.Struct({
  request: EnvironmentUpdateRequest,
});
export type RequestEnvironmentUpdateResponse = typeof RequestEnvironmentUpdateResponse.Type;

export const LinkedEnvironment = Schema.Struct({
  reachability: Schema.optionalKey(Schema.NullOr(Bounded(300))),
  relayConnected: Schema.optionalKey(Schema.Boolean),
  id: EnvironmentId,
  name: Bounded(100),
  hostname: Bounded(255),
  os: OsPlatform,
  arch: Bounded(32),
  scuttleVersion: Bounded(40),
  status: EnvironmentStatus,
  localServer: LocalServerState,
  lastSeenAt: Schema.NullOr(Timestamp),
  createdAt: Timestamp,
  updates: Schema.optionalKey(EnvironmentUpdateReport),
  pendingUpdate: Schema.optionalKey(EnvironmentUpdateRequest),
});
export type LinkedEnvironment = typeof LinkedEnvironment.Type;

export const PairApproveResponse = Schema.Struct({ environment: LinkedEnvironment });
export type PairApproveResponse = typeof PairApproveResponse.Type;

export const EnvironmentList = Schema.Struct({ environments: Schema.Array(LinkedEnvironment) });
export type EnvironmentList = typeof EnvironmentList.Type;

export const HeartbeatRequest = Schema.Struct({
  scuttleVersion: Schema.optionalKey(Bounded(40)),
  localServer: Schema.optionalKey(LocalServerState),
  reachability: Schema.optionalKey(Bounded(300)),
  updates: Schema.optionalKey(EnvironmentUpdateReport),
});
export type HeartbeatRequest = typeof HeartbeatRequest.Type;

export const HeartbeatResponse = Schema.Struct({
  environmentId: EnvironmentId,
  status: EnvironmentStatus,
  nextHeartbeatSeconds: Schema.Number,
  updateRequest: Schema.optionalKey(EnvironmentUpdateRequest),
});
export type HeartbeatResponse = typeof HeartbeatResponse.Type;

const Slug = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/));

/**
 * The only preferences that leave the machine. Every key is a non-secret UI choice; decode it
 * with `strictParseOptions` so an unknown key, such as an API key, is rejected, not stripped.
 */
export const SyncedSettings = Schema.Struct({
  theme: Schema.optionalKey(Slug),
  sansFont: Schema.optionalKey(Slug),
  displayFont: Schema.optionalKey(Slug),
  monoFont: Schema.optionalKey(Slug),
  ditherBackground: Schema.optionalKey(Schema.Boolean),
  enterBehavior: Schema.optionalKey(Schema.Literals(["enter", "mod-enter"])),
  activeTurnDispatch: Schema.optionalKey(Schema.Literals(["steer", "queue"])),
  notifyOnTurnComplete: Schema.optionalKey(Schema.Boolean),
  notifyOnlyWhenUnfocused: Schema.optionalKey(Schema.Boolean),
  favoriteModels: Schema.optionalKey(Schema.Array(Bounded(200)).check(Schema.isMaxLength(200))),
});
export type SyncedSettings = typeof SyncedSettings.Type;

export const strictParseOptions = { onExcessProperty: "error" } as const;

const SettingsVersion = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

export const SettingsSnapshot = Schema.Struct({
  version: SettingsVersion,
  settings: SyncedSettings,
  updatedAt: Schema.NullOr(Timestamp),
});
export type SettingsSnapshot = typeof SettingsSnapshot.Type;

export const PutSettingsRequest = Schema.Struct({
  baseVersion: SettingsVersion,
  settings: SyncedSettings,
});
export type PutSettingsRequest = typeof PutSettingsRequest.Type;

export const SettingsConflict = Schema.Struct({
  error: Schema.String,
  current: SettingsSnapshot,
});
export type SettingsConflict = typeof SettingsConflict.Type;

/** Derived from the normalized Git remote, so one repo is one project on every machine. */
export const CloudProjectId = Bounded(128).pipe(Schema.brand("CloudProjectId"));
export type CloudProjectId = typeof CloudProjectId.Type;

/** A synced project. It carries no local path: where a repo lives is each machine's business. */
export const CloudProject = Schema.Struct({
  id: CloudProjectId,
  name: Bounded(200),
  repoUrl: Bounded(2048),
  githubRepo: Schema.optionalKey(Schema.NullOr(Bounded(200))),
  defaultBranch: Schema.optionalKey(Schema.NullOr(Bounded(255))),
  updatedAt: Timestamp,
  deletedAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
});
export type CloudProject = typeof CloudProject.Type;

export const CloudProjectsSnapshot = Schema.Struct({
  projects: Schema.Array(CloudProject),
  syncedAt: Timestamp,
});
export type CloudProjectsSnapshot = typeof CloudProjectsSnapshot.Type;

export const SyncCloudProjectsRequest = Schema.Struct({
  projects: Schema.Array(CloudProject).check(Schema.isMaxLength(500)),
});
export type SyncCloudProjectsRequest = typeof SyncCloudProjectsRequest.Type;
