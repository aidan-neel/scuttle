import { DevServerId, ProjectId, ThreadId, TunnelId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { EnvironmentId } from "./cloud.ts";

const Bounded = (max: number) => Schema.String.check(Schema.isBetweenLength(1, max));

export const NetworkPort = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(65535),
);

export const DevServerName = Bounded(64).check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 ._:-]*$/, {
    message: "A dev server name uses letters, digits, spaces, and . _ : - only.",
  }),
);

const EnvKey = Schema.String.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/));

/** `managed` servers are started, restarted, and stopped by this Scuttle server; `external` ones were already listening when a start asked for their port. */
export const DevServerOrigin = Schema.Literals(["managed", "external"]);
export type DevServerOrigin = typeof DevServerOrigin.Type;

export const DevServerStatus = Schema.Literals(["starting", "running", "stopped", "crashed"]);
export type DevServerStatus = typeof DevServerStatus.Type;

const DevServerBase = {
  id: DevServerId,
  origin: DevServerOrigin,
  projectId: Schema.NullOr(ProjectId),
  threadId: Schema.NullOr(ThreadId),
  name: Schema.String,
  command: Schema.String,
  cwd: Schema.String,
  startedAt: Schema.String,
  lastOutputAt: Schema.NullOr(Schema.String),
  /** Something to know about a server that is up or coming up, such as a crash Scuttle restarted it from. */
  notice: Schema.optionalKey(Schema.String),
};

export const DevServerStarting = Schema.Struct({
  ...DevServerBase,
  status: Schema.Literal("starting"),
  pid: Schema.Number,
  port: Schema.NullOr(NetworkPort),
});

export const DevServerRunning = Schema.Struct({
  ...DevServerBase,
  status: Schema.Literal("running"),
  pid: Schema.NullOr(Schema.Number),
  port: NetworkPort,
  url: Schema.String,
});

export const DevServerStopped = Schema.Struct({
  ...DevServerBase,
  status: Schema.Literal("stopped"),
  exitCode: Schema.NullOr(Schema.Number),
  stoppedAt: Schema.String,
});

export const DevServerCrashed = Schema.Struct({
  ...DevServerBase,
  status: Schema.Literal("crashed"),
  exitCode: Schema.NullOr(Schema.Number),
  stoppedAt: Schema.String,
  error: Schema.String,
});

export const DevServerSnapshot = Schema.Union([
  DevServerStarting,
  DevServerRunning,
  DevServerStopped,
  DevServerCrashed,
]);
export type DevServerSnapshot = typeof DevServerSnapshot.Type;

export const StartDevServerRequest = Schema.Struct({
  name: Schema.optionalKey(DevServerName),
  command: Bounded(2_000),
  cwd: Bounded(1_024),
  projectId: Schema.optionalKey(ProjectId),
  threadId: Schema.optionalKey(ThreadId),
  port: Schema.optionalKey(NetworkPort),
  env: Schema.optionalKey(Schema.Record(EnvKey, Schema.String.check(Schema.isMaxLength(8_192)))),
  reuseExisting: Schema.optionalKey(Schema.Boolean),
});
export type StartDevServerRequest = typeof StartDevServerRequest.Type;

export const StartDevServerResult = Schema.Struct({
  server: DevServerSnapshot,
  reused: Schema.Boolean,
});
export type StartDevServerResult = typeof StartDevServerResult.Type;

export const DevServerLogStream = Schema.Literals(["stdout", "stderr"]);
export type DevServerLogStream = typeof DevServerLogStream.Type;

export const DevServerLogLine = Schema.Struct({
  stream: DevServerLogStream,
  text: Schema.String,
  at: Schema.String,
});
export type DevServerLogLine = typeof DevServerLogLine.Type;

export const DevServerLogs = Schema.Struct({
  id: DevServerId,
  lines: Schema.Array(DevServerLogLine),
  truncated: Schema.Boolean,
});
export type DevServerLogs = typeof DevServerLogs.Type;

/** `ssh` forwards a port on a linked environment; `local` exposes a port on this machine. */
export const TunnelTransport = Schema.Literals(["ssh", "local"]);
export type TunnelTransport = typeof TunnelTransport.Type;

const TunnelBase = {
  id: TunnelId,
  label: Schema.String,
  transport: TunnelTransport,
  environmentId: Schema.NullOr(EnvironmentId),
  environmentName: Schema.String,
  devServerId: Schema.NullOr(DevServerId),
  remoteHost: Schema.String,
  remotePort: NetworkPort,
  localPort: NetworkPort,
  localUrl: Schema.String,
  proxyPath: Schema.String,
  openedAt: Schema.String,
};

export const TunnelConnecting = Schema.Struct({
  ...TunnelBase,
  status: Schema.Literal("connecting"),
});

export const TunnelOpen = Schema.Struct({ ...TunnelBase, status: Schema.Literal("open") });

export const TunnelFailed = Schema.Struct({
  ...TunnelBase,
  status: Schema.Literal("error"),
  error: Schema.String,
});

export const TunnelSnapshot = Schema.Union([TunnelConnecting, TunnelOpen, TunnelFailed]);
export type TunnelSnapshot = typeof TunnelSnapshot.Type;

export const OpenTunnelRequest = Schema.Struct({
  devServerId: Schema.optionalKey(DevServerId),
  environmentId: Schema.optionalKey(EnvironmentId),
  remoteHost: Schema.optionalKey(Bounded(255)),
  remotePort: Schema.optionalKey(NetworkPort),
  localPort: Schema.optionalKey(NetworkPort),
  label: Schema.optionalKey(Bounded(80)),
});
export type OpenTunnelRequest = typeof OpenTunnelRequest.Type;

export const OpenTunnelResult = Schema.Struct({
  tunnel: TunnelSnapshot,
  reused: Schema.Boolean,
});
export type OpenTunnelResult = typeof OpenTunnelResult.Type;
