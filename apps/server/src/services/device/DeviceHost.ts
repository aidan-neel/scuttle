import type {
  DeviceHostId,
  DeviceHostKind,
  DeviceHostSummary,
  DevicePlatform,
  DeviceSummary,
} from "@scuttle/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class DeviceHostError extends Schema.TaggedError<DeviceHostError>()("DeviceHostError", {
  hostId: Schema.String,
  step: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Device host "${this.hostId}" failed while ${this.step}: ${this.detail}`;
  }
}

export const DeviceOperationReason = Schema.Literals([
  "request_failed",
  "hub_rejected",
  "command_failed",
  "invalid_payload",
]);
export type DeviceOperationReason = typeof DeviceOperationReason.Type;

export class DeviceOperationError extends Schema.TaggedError<DeviceOperationError>()(
  "DeviceOperationError",
  { operation: Schema.String, reason: DeviceOperationReason, detail: Schema.String },
) {
  override get message(): string {
    return `Device ${this.operation} failed (${this.reason}): ${this.detail}`;
  }
}

export class DeviceActionUnavailableError extends Schema.TaggedError<DeviceActionUnavailableError>()(
  "DeviceActionUnavailableError",
  {
    operation: Schema.String,
    platform: Schema.Literals(["ios", "android"]),
    reason: Schema.Literals(["unsupported", "helper_missing"]),
  },
) {
  override get message(): string {
    return this.reason === "helper_missing"
      ? `${this.operation} needs the serve-sim helper, which this device hub did not install. Restart devices in Settings → Devices.`
      : `${this.operation} is not supported on ${this.platform} devices.`;
  }
}

export interface DeviceCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export interface DeviceRunOptions {
  readonly timeoutMs?: number;
  readonly stdin?: string;
}

export type DeviceCommandRunner = (
  command: string,
  args: ReadonlyArray<string>,
  options?: DeviceRunOptions,
) => Effect.Effect<DeviceCommandResult>;

export type HostDevice = Omit<DeviceSummary, "hostId" | "hostLabel">;

export interface DeviceHubEndpoint {
  readonly origin: string;
  readonly token: string;
}

export interface AgentDeviceEndpoint {
  readonly baseUrl: string;
  readonly token: string;
}

export interface DeviceListing {
  readonly devices: ReadonlyArray<HostDevice>;
  readonly detail: string | null;
}

export interface DeviceOperations {
  readonly list: Effect.Effect<DeviceListing, DeviceOperationError>;
  readonly boot: (device: HostDevice) => Effect.Effect<string, DeviceOperationError>;
  readonly shutdown: (device: HostDevice) => Effect.Effect<void, DeviceOperationError>;
  readonly screenshot: (device: HostDevice) => Effect.Effect<Uint8Array, DeviceOperationError>;
}

export interface DeviceHelpers {
  readonly serveSimAxSettings: string | null;
  readonly serveSimCli: string | null;
}

export interface DeviceHostReady {
  readonly nodePath: string;
  readonly hub: DeviceHubEndpoint;
  readonly devices: DeviceOperations;
  readonly run: DeviceCommandRunner;
  readonly helpers: DeviceHelpers;
  readonly agentDevice: AgentDeviceEndpoint | null;
}

export interface DeviceHostStartOptions {
  readonly agent: boolean;
}

export interface DeviceHostOperations {
  readonly id: DeviceHostId;
  readonly kind: DeviceHostKind;
  readonly label: string;
  readonly summary: Effect.Effect<DeviceHostSummary>;
  readonly start: (
    options: DeviceHostStartOptions,
  ) => Effect.Effect<DeviceHostReady, DeviceHostError>;
  readonly current: Effect.Effect<DeviceHostReady | null>;
  readonly stop: Effect.Effect<void>;
}

export const vendorPrefix = (platform: DevicePlatform) =>
  platform === "ios" ? "/vendor/serve-sim" : "/vendor/serve-emu";

export const boundDetail = (text: string, max = 2_000) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
