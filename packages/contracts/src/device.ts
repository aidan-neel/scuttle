import * as Schema from "effect/Schema";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const Bounded = (max: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

export const DeviceHostId = NonEmpty.pipe(Schema.brand("DeviceHostId"));
export type DeviceHostId = typeof DeviceHostId.Type;

export const DeviceId = NonEmpty.pipe(Schema.brand("DeviceId"));
export type DeviceId = typeof DeviceId.Type;

export const LOCAL_DEVICE_HOST_ID = DeviceHostId.make("local");

export const DEVICE_HUB_ROUTE_PREFIX = "/api/devices/hub";

export const DevicePlatform = Schema.Literals(["ios", "android"]);
export type DevicePlatform = typeof DevicePlatform.Type;

export const DeviceHostKind = Schema.Literals(["local", "ssh"]);
export type DeviceHostKind = typeof DeviceHostKind.Type;

export const DeviceHostStatus = Schema.Literals([
  "idle",
  "starting",
  "ready",
  "failed",
  "unavailable",
]);
export type DeviceHostStatus = typeof DeviceHostStatus.Type;

const SshTarget = Bounded(255).check(
  Schema.isPattern(/^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);
const IdentityFile = Bounded(1024).check(Schema.isPattern(/^[^-\s][^\r\n\0]*$/));
const SshPort = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(65535),
);

export const SshDeviceHostConfig = Schema.Struct({
  id: DeviceHostId,
  label: Bounded(80),
  target: SshTarget,
  port: Schema.optionalKey(SshPort),
  identityFile: Schema.optionalKey(IdentityFile),
});
export type SshDeviceHostConfig = typeof SshDeviceHostConfig.Type;

export const SshDeviceHostInput = Schema.Struct({
  label: Bounded(80),
  target: SshTarget,
  port: Schema.optionalKey(SshPort),
  identityFile: Schema.optionalKey(IdentityFile),
});
export type SshDeviceHostInput = typeof SshDeviceHostInput.Type;

export const DeviceSettings = Schema.Struct({
  enabled: Schema.Boolean,
  agentsCanUseDevices: Schema.Boolean,
  sshHosts: Schema.Array(SshDeviceHostConfig),
});
export type DeviceSettings = typeof DeviceSettings.Type;

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  enabled: false,
  agentsCanUseDevices: false,
  sshHosts: [],
};

export const UpdateDeviceSettingsInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  agentsCanUseDevices: Schema.optionalKey(Schema.Boolean),
});
export type UpdateDeviceSettingsInput = typeof UpdateDeviceSettingsInput.Type;

export const DevicePlatformAvailability = Schema.Struct({
  platform: DevicePlatform,
  available: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
});
export type DevicePlatformAvailability = typeof DevicePlatformAvailability.Type;

export const DeviceToolVersion = Schema.Struct({
  requiredVersion: Schema.String,
  installedVersions: Schema.Array(Schema.String),
  runningVersion: Schema.NullOr(Schema.String),
});
export type DeviceToolVersion = typeof DeviceToolVersion.Type;

export const DeviceToolVersions = Schema.Struct({
  hub: DeviceToolVersion,
  agent: DeviceToolVersion,
});
export type DeviceToolVersions = typeof DeviceToolVersions.Type;

export const DeviceHostSummary = Schema.Struct({
  id: DeviceHostId,
  kind: DeviceHostKind,
  label: Schema.String,
  status: DeviceHostStatus,
  platforms: Schema.Array(DevicePlatformAvailability),
  error: Schema.optionalKey(Schema.String),
  toolVersions: Schema.optionalKey(DeviceToolVersions),
});
export type DeviceHostSummary = typeof DeviceHostSummary.Type;

export const DeviceSummary = Schema.Struct({
  id: DeviceId,
  hostId: DeviceHostId,
  hostLabel: Schema.String,
  platform: DevicePlatform,
  name: Schema.String,
  version: Schema.String,
  booted: Schema.Boolean,
  physical: Schema.Boolean,
});
export type DeviceSummary = typeof DeviceSummary.Type;

export const DeviceSession = Schema.Struct({
  hostId: DeviceHostId,
  deviceId: DeviceId,
  platform: DevicePlatform,
  name: Schema.String,
  openedAt: Schema.String,
});
export type DeviceSession = typeof DeviceSession.Type;

export const DeviceRef = Schema.Struct({ hostId: DeviceHostId, deviceId: DeviceId });
export type DeviceRef = typeof DeviceRef.Type;

export const DeviceAppearance = Schema.Literals(["light", "dark"]);
export type DeviceAppearance = typeof DeviceAppearance.Type;

export const DeviceTextSize = Schema.Literals(["small", "default", "large", "extra-large"]);
export type DeviceTextSize = typeof DeviceTextSize.Type;

export const DeviceToggle = Schema.Literals([
  "reduceMotion",
  "increaseContrast",
  "reduceTransparency",
  "showBorders",
  "voiceOver",
  "networkEnabled",
]);
export type DeviceToggle = typeof DeviceToggle.Type;

export const DevicePermission = Schema.Literals([
  "camera",
  "microphone",
  "photos",
  "contacts",
  "calendar",
  "reminders",
  "location",
  "notifications",
  "motion",
  "media-library",
  "faceid",
]);
export type DevicePermission = typeof DevicePermission.Type;

export const DevicePermissionDecision = Schema.Literals(["grant", "revoke", "reset"]);
export type DevicePermissionDecision = typeof DevicePermissionDecision.Type;

const AppId = Bounded(255).check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/));
const DeviceUrl = Bounded(2048).check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/));
const Latitude = Schema.Number.check(
  Schema.isGreaterThanOrEqualTo(-90),
  Schema.isLessThanOrEqualTo(90),
);
const Longitude = Schema.Number.check(
  Schema.isGreaterThanOrEqualTo(-180),
  Schema.isLessThanOrEqualTo(180),
);

export const DeviceActionInput = Schema.Union([
  Schema.Struct({ type: Schema.Literal("setAppearance"), value: DeviceAppearance }),
  Schema.Struct({ type: Schema.Literal("setTextSize"), value: DeviceTextSize }),
  Schema.Struct({
    type: Schema.Literal("setToggle"),
    setting: DeviceToggle,
    value: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("setLocation"),
    latitude: Latitude,
    longitude: Longitude,
  }),
  Schema.Struct({ type: Schema.Literal("clearLocation") }),
  Schema.Struct({
    type: Schema.Literal("setPermission"),
    permission: DevicePermission,
    decision: DevicePermissionDecision,
    appId: AppId,
  }),
  Schema.Struct({ type: Schema.Literal("openUrl"), url: DeviceUrl }),
  Schema.Struct({ type: Schema.Literal("launchApp"), appId: AppId }),
  Schema.Struct({ type: Schema.Literal("terminateApp"), appId: AppId }),
  Schema.Struct({
    type: Schema.Literal("sendPush"),
    appId: AppId,
    payload: Schema.Union([Bounded(4000), Schema.Record(Schema.String, Schema.Unknown)]),
  }),
]);
export type DeviceActionInput = typeof DeviceActionInput.Type;
export type DeviceActionType = DeviceActionInput["type"];

export const DeviceForegroundApp = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
});
export type DeviceForegroundApp = typeof DeviceForegroundApp.Type;

export const DeviceToggleState = Schema.Struct({
  reduceMotion: Schema.optionalKey(Schema.Boolean),
  increaseContrast: Schema.optionalKey(Schema.Boolean),
  reduceTransparency: Schema.optionalKey(Schema.Boolean),
  showBorders: Schema.optionalKey(Schema.Boolean),
  voiceOver: Schema.optionalKey(Schema.Boolean),
  networkEnabled: Schema.optionalKey(Schema.Boolean),
});
export type DeviceToggleState = typeof DeviceToggleState.Type;

export const DeviceDetail = Schema.Struct({
  hostId: DeviceHostId,
  deviceId: DeviceId,
  platform: DevicePlatform,
  foregroundApp: Schema.NullOr(DeviceForegroundApp),
  appearance: Schema.NullOr(DeviceAppearance),
  textSize: Schema.NullOr(DeviceTextSize),
  toggles: DeviceToggleState,
});
export type DeviceDetail = typeof DeviceDetail.Type;

export const DeviceServiceState = Schema.Struct({
  settings: DeviceSettings,
  hosts: Schema.Array(DeviceHostSummary),
  devices: Schema.Array(DeviceSummary),
  activeSessions: Schema.Array(DeviceSession),
});
export type DeviceServiceState = typeof DeviceServiceState.Type;

export const SshFailureReason = Schema.Literals([
  "host_key_unknown",
  "host_key_changed",
  "auth",
  "resolve",
  "connect",
  "windows_host",
  "node_missing",
  "unsupported_host",
  "failed",
]);
export type SshFailureReason = typeof SshFailureReason.Type;

export const SshDeviceHostTestResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ok"),
    nodePath: Schema.String,
    platforms: Schema.Array(DevicePlatformAvailability),
    toolVersions: Schema.NullOr(DeviceToolVersions),
  }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    reason: SshFailureReason,
    message: Schema.String,
  }),
]);
export type SshDeviceHostTestResult = typeof SshDeviceHostTestResult.Type;
