import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AgentDeviceEndpoint, DeviceCommandRunner } from "./DeviceHost.ts";
import { type DeviceEnvironment, httpAnswers, makeLocalRunner } from "./deviceProcess.ts";

const DAEMON_START_TIMEOUT_MS = 30_000;

const DaemonFile = Schema.Struct({
  httpPort: Schema.Int,
  token: Schema.String,
  pid: Schema.optionalKey(Schema.Int),
  version: Schema.optionalKey(Schema.String),
});
const decodeDaemonFile = Schema.decodeUnknownOption(Schema.fromJsonString(DaemonFile));

export interface AgentDaemonOptions {
  readonly nodePath: string;
  readonly entryPath: string;
  readonly stateDir: string;
  readonly env: DeviceEnvironment;
  readonly runner?: DeviceCommandRunner;
}

export const agentDaemonEnvironment = (env: DeviceEnvironment, stateDir: string) => {
  const {
    AGENT_DEVICE_DAEMON_BASE_URL: _baseUrl,
    AGENT_DEVICE_DAEMON_AUTH_TOKEN: _token,
    AGENT_DEVICE_CONFIG: _config,
    ...rest
  } = env;

  return {
    ...rest,
    AGENT_DEVICE_STATE_DIR: stateDir,
    AGENT_DEVICE_DAEMON_SERVER_MODE: "http",
    AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: "0",
    AGENT_DEVICE_NO_UPDATE_NOTIFIER: "1",
    FORCE_COLOR: "0",
    NO_COLOR: "1",
  };
};

const readDaemonFile = (stateDir: string) => {
  try {
    const decoded = decodeDaemonFile(
      NodeFS.readFileSync(NodePath.join(stateDir, "daemon.json"), "utf8"),
    );
    return decoded._tag === "Some" ? decoded.value : null;
  } catch {
    return null;
  }
};

const endpointFor = (file: typeof DaemonFile.Type): AgentDeviceEndpoint => ({
  baseUrl: `http://127.0.0.1:${file.httpPort}`,
  token: file.token,
});

const daemonHealthy = (file: typeof DaemonFile.Type) =>
  Effect.promise(() => httpAnswers(`${endpointFor(file).baseUrl}/health`));

const runnerFor = (options: AgentDaemonOptions) =>
  options.runner ??
  makeLocalRunner(agentDaemonEnvironment(options.env, options.stateDir), options.stateDir);

export const startAgentDaemon = Effect.fn("AgentDeviceDaemon.start")(function* (
  options: AgentDaemonOptions,
) {
  yield* Effect.sync(() => NodeFS.mkdirSync(options.stateDir, { recursive: true, mode: 0o700 }));
  const existing = readDaemonFile(options.stateDir);
  if (existing !== null && (yield* daemonHealthy(existing))) return endpointFor(existing);

  const result = yield* runnerFor(options)(
    options.nodePath,
    [options.entryPath, "devices", "--json"],
    {
      timeoutMs: DAEMON_START_TIMEOUT_MS,
    },
  );
  const started = readDaemonFile(options.stateDir);
  if (started !== null && (yield* daemonHealthy(started))) return endpointFor(started);

  return yield* Effect.fail(
    new Error(
      `The agent-device daemon did not start (exit code ${result.code}). Check ${options.stateDir} for its logs. ${result.stderr.trim().slice(-500)}`.trim(),
    ),
  );
});

export const stopAgentDaemon = Effect.fn("AgentDeviceDaemon.stop")(function* (
  options: AgentDaemonOptions,
) {
  if (readDaemonFile(options.stateDir) === null) return;
  yield* runnerFor(options)(
    options.nodePath,
    [options.entryPath, "daemon", "stop", "--state-dir", options.stateDir],
    { timeoutMs: 15_000 },
  );
});
