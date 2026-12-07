import * as NodeCrypto from "node:crypto";
import {
  DevicePlatformAvailability,
  type DeviceHostStatus,
  type DeviceHostSummary,
  type DeviceToolVersions as DeviceToolVersionsType,
  DeviceToolVersions,
  type SshDeviceHostConfig,
  type SshDeviceHostTestResult,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  type DeviceCommandRunner,
  DeviceHostError,
  type DeviceHostOperations,
  type DeviceHostReady,
} from "./DeviceHost.ts";
import { makeDeviceHubOperations } from "./DeviceHubOperations.ts";
import {
  type DeviceEnvironment,
  makeLocalRunner,
  reserveLoopbackPort,
  waitForHttp,
} from "./deviceProcess.ts";
import { stopProcess } from "./localHubProcess.ts";
import {
  classifySshFailure,
  remoteExec,
  remoteShell,
  sshCommandArgs,
  sshForwardArgs,
} from "./sshCommand.ts";
import {
  remoteDeviceScript,
  remoteNodeLauncher,
  type RemoteDeviceMode,
} from "./sshDeviceScript.ts";

const PROBE_TIMEOUT_MS = 45_000;
const START_TIMEOUT_MS = 20 * 60_000;
const FORWARD_READY_TIMEOUT_MS = 15_000;

const ProbeResult = Schema.Struct({
  nodePath: Schema.String,
  platforms: Schema.Array(DevicePlatformAvailability),
  tools: Schema.NullOr(DeviceToolVersions),
});

const StartResult = Schema.Struct({
  ...ProbeResult.fields,
  hubPort: Schema.Int,
  hubToken: Schema.String,
  daemonPort: Schema.optionalKey(Schema.Int),
  daemonToken: Schema.optionalKey(Schema.String),
  helpers: Schema.Struct({
    serveSimAxSettings: Schema.NullOr(Schema.String),
    serveSimCli: Schema.NullOr(Schema.String),
  }),
});

const lastLine = (stdout: string) =>
  stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1) ?? "";

export const decodeProbeOutput = (stdout: string) =>
  Schema.decodeUnknownOption(Schema.fromJsonString(ProbeResult))(lastLine(stdout));

export const decodeStartOutput = (stdout: string) =>
  Schema.decodeUnknownOption(Schema.fromJsonString(StartResult))(lastLine(stdout));

/** Names this server's state folder on the SSH host, so two servers never share one. */
export const sshHostOwner = (dataDir: string, hostId: string) =>
  NodeCrypto.createHash("sha256").update(`${dataDir}\0${hostId}`).digest("hex").slice(0, 24);

const runRemoteScript = (
  runner: DeviceCommandRunner,
  config: SshDeviceHostConfig,
  owner: string,
  mode: RemoteDeviceMode,
  agent: boolean,
) =>
  runner("ssh", sshCommandArgs(config, remoteShell(remoteNodeLauncher)), {
    stdin: remoteDeviceScript(owner, mode, agent),
    timeoutMs: mode === "start" ? START_TIMEOUT_MS : PROBE_TIMEOUT_MS,
  });

export const testSshHost = Effect.fn("SshDeviceHost.test")(function* (
  config: SshDeviceHostConfig,
  dataDir: string,
  runner: DeviceCommandRunner,
) {
  const result = yield* runRemoteScript(
    runner,
    config,
    sshHostOwner(dataDir, config.id),
    "probe",
    false,
  );
  if (result.code !== 0) {
    return {
      kind: "failed",
      ...classifySshFailure(config.target, result),
    } satisfies SshDeviceHostTestResult;
  }
  const probe = decodeProbeOutput(result.stdout);
  if (Option.isNone(probe)) {
    return {
      kind: "failed",
      reason: "failed",
      message: `${config.target} answered, but its probe output was not readable. Check that its login shell prints nothing on non-interactive sessions.`,
    } satisfies SshDeviceHostTestResult;
  }

  return {
    kind: "ok",
    nodePath: probe.value.nodePath,
    platforms: probe.value.platforms,
    toolVersions: probe.value.tools,
  } satisfies SshDeviceHostTestResult;
});

export interface SshDeviceHostOptions {
  readonly config: SshDeviceHostConfig;
  readonly dataDir: string;
  readonly env: DeviceEnvironment;
  readonly onChange: () => void;
  readonly runner?: DeviceCommandRunner;
}

interface Tunnel {
  readonly proc: Bun.Subprocess<"ignore", "ignore", "pipe">;
  readonly ready: DeviceHostReady;
}

export const makeSshDeviceHost = (options: SshDeviceHostOptions): DeviceHostOperations => {
  const { config } = options;
  const runner = options.runner ?? makeLocalRunner(options.env);
  const owner = sshHostOwner(options.dataDir, config.id);
  const lock = Semaphore.makeUnsafe(1);
  let tunnel: Tunnel | null = null;
  let status: DeviceHostStatus = "idle";
  let error: string | null = null;
  let platforms: ReadonlyArray<DevicePlatformAvailability> = [];
  let toolVersions: DeviceToolVersionsType | null = null;
  let activated = false;
  let stopping = false;

  const setStatus = (next: DeviceHostStatus, detail: string | null = null) => {
    status = next;
    error = detail;
    options.onChange();
  };

  const fail = (step: string, detail: string) =>
    new DeviceHostError({ hostId: config.id, step, detail });

  const run: DeviceCommandRunner = (command, args, runOptions) =>
    runner("ssh", sshCommandArgs(config, remoteExec(owner, command, args)), runOptions);

  const openTunnel = async (forwards: ReadonlyArray<{ localPort: number; remotePort: number }>) => {
    const proc = Bun.spawn(["ssh", ...sshForwardArgs(config, forwards)], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      env: { ...options.env },
      windowsHide: true,
    });
    const stderr = new Response(proc.stderr).text();
    const hubPort = forwards[0]?.localPort ?? 0;
    const ready = await waitForHttp(
      `http://127.0.0.1:${hubPort}/readyz`,
      FORWARD_READY_TIMEOUT_MS,
      () => proc.exitCode === null,
    );
    if (ready) return proc;
    await stopProcess(proc);
    const detail = (await stderr.catch(() => "")).trim();
    throw new Error(detail || "The forwarded device hub did not answer.");
  };

  const connect = Effect.fn("SshDeviceHost.connect")(function* (agent: boolean) {
    activated = true;
    const result = yield* runRemoteScript(runner, config, owner, "start", agent);
    if (result.code !== 0) {
      return yield* fail(
        "starting device tools over SSH",
        classifySshFailure(config.target, result).message,
      );
    }
    const started = decodeStartOutput(result.stdout);
    if (Option.isNone(started)) {
      return yield* fail(
        "reading the host's device endpoints",
        "The SSH host printed no readable result.",
      );
    }
    const remote = started.value;
    platforms = remote.platforms;
    toolVersions = remote.tools;

    const reservePort = Effect.tryPromise({
      try: reserveLoopbackPort,
      catch: (cause) => fail("reserving a local port", String(cause)),
    });
    const hubLocal = yield* reservePort;
    const daemonLocal = remote.daemonPort === undefined ? null : yield* reservePort;
    const forwards = [
      { localPort: hubLocal, remotePort: remote.hubPort },
      ...(daemonLocal === null || remote.daemonPort === undefined
        ? []
        : [{ localPort: daemonLocal, remotePort: remote.daemonPort }]),
    ];
    const proc = yield* Effect.tryPromise({
      try: () => openTunnel(forwards),
      catch: (cause) =>
        fail("forwarding ports over SSH", cause instanceof Error ? cause.message : String(cause)),
    });

    const origin = `http://127.0.0.1:${hubLocal}`;
    const ready: DeviceHostReady = {
      nodePath: remote.nodePath,
      hub: { origin, token: remote.hubToken },
      devices: makeDeviceHubOperations({
        origin,
        token: remote.hubToken,
        run,
        androidAvailable: Effect.sync(() =>
          platforms.some((entry) => entry.platform === "android" && entry.available),
        ),
      }),
      run,
      helpers: remote.helpers,
      agentDevice:
        daemonLocal !== null && remote.daemonToken !== undefined
          ? { baseUrl: `http://127.0.0.1:${daemonLocal}`, token: remote.daemonToken }
          : null,
    };
    const current: Tunnel = { proc, ready };
    tunnel = current;
    void proc.exited.then(() => {
      if (tunnel !== current || stopping) return;
      tunnel = null;
      setStatus("failed", `The SSH tunnel to ${config.target} closed. Open a device to reconnect.`);
    });

    return ready;
  });

  const start: DeviceHostOperations["start"] = (startOptions) =>
    lock.withPermit(
      Effect.gen(function* () {
        stopping = false;
        const existing = tunnel;
        const agentMatches = (existing?.ready.agentDevice !== null) === startOptions.agent;
        if (existing !== null && existing.proc.exitCode === null && agentMatches) {
          return existing.ready;
        }
        if (existing !== null) {
          tunnel = null;
          yield* Effect.promise(() => stopProcess(existing.proc));
        }
        setStatus("starting");
        const ready = yield* connect(startOptions.agent);
        setStatus("ready");

        return ready;
      }).pipe(Effect.tapError((cause) => Effect.sync(() => setStatus("failed", cause.message)))),
    );

  const stop = lock.withPermit(
    Effect.gen(function* () {
      stopping = true;
      const previous = tunnel;
      tunnel = null;
      if (previous !== null) yield* Effect.promise(() => stopProcess(previous.proc));
      if (activated)
        yield* runRemoteScript(runner, config, owner, "stop", false).pipe(Effect.ignore);
      activated = false;
      if (status !== "idle") setStatus("idle");
    }),
  );

  const summary = Effect.sync((): DeviceHostSummary => ({
    id: config.id,
    kind: "ssh",
    label: config.label,
    status,
    platforms,
    ...(error === null ? {} : { error }),
    ...(toolVersions === null ? {} : { toolVersions }),
  }));

  return {
    id: config.id,
    kind: "ssh",
    label: config.label,
    summary,
    start,
    current: Effect.sync(() =>
      tunnel === null || tunnel.proc.exitCode !== null ? null : tunnel.ready,
    ),
    stop,
  };
};
