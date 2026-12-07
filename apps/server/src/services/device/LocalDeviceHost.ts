import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  type DeviceHostStatus,
  type DeviceHostSummary,
  type DevicePlatformAvailability,
  LOCAL_DEVICE_HOST_ID,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { startAgentDaemon, stopAgentDaemon } from "./agentDeviceDaemon.ts";
import {
  type AgentDeviceEndpoint,
  DeviceHostError,
  type DeviceHostOperations,
  type DeviceHostReady,
} from "./DeviceHost.ts";
import { makeDeviceHubOperations } from "./DeviceHubOperations.ts";
import { type DeviceEnvironment, errorText, makeLocalRunner } from "./deviceProcess.ts";
import {
  AGENT_DEVICE_TOOL,
  devicePathEntries,
  type DeviceToolPaths,
  ensureTool,
  HUB_TOOL,
  inspectToolVersions,
  makeWhich,
  resolveNodeExecutable,
  resolvePackageManager,
  type Which,
} from "./DeviceToolchain.ts";
import { type LocalHubProcess, spawnLocalHub, stopLocalHub } from "./localHubProcess.ts";

export interface LocalDeviceHostOptions {
  readonly dataDir: string;
  readonly env: DeviceEnvironment;
  readonly platform: NodeJS.Platform;
  readonly onChange: () => void;
}

const IOS_NEEDS_MAC = "iOS Simulators need macOS with Xcode.";

export const androidSdkRoot = (
  env: DeviceEnvironment,
  exists: (path: string) => boolean = NodeFS.existsSync,
): string | null => {
  const home = env.HOME ?? env.USERPROFILE ?? "";
  const candidates = [
    env.ANDROID_HOME?.trim(),
    env.ANDROID_SDK_ROOT?.trim(),
    home ? NodePath.join(home, "Library", "Android", "sdk") : undefined,
    home ? NodePath.join(home, "Android", "Sdk") : undefined,
    env.LOCALAPPDATA ? NodePath.join(env.LOCALAPPDATA, "Android", "Sdk") : undefined,
  ];

  return (
    candidates.find(
      (root): root is string =>
        root !== undefined && root.length > 0 && exists(NodePath.join(root, "platform-tools")),
    ) ?? null
  );
};

export const detectLocalPlatforms = (
  platform: NodeJS.Platform,
  sdkRoot: string | null,
  which: Which,
  exists: (path: string) => boolean = NodeFS.existsSync,
): ReadonlyArray<DevicePlatformAvailability> => {
  const iosReason =
    platform !== "darwin"
      ? IOS_NEEDS_MAC
      : which("xcrun") === null
        ? "Xcode command line tools were not found. Install Xcode, then run `xcode-select --install`."
        : null;
  const exe = platform === "win32" ? ".exe" : "";
  const androidReason =
    sdkRoot === null
      ? "Android SDK was not found. Install it with Android Studio or set ANDROID_HOME."
      : !exists(NodePath.join(sdkRoot, "platform-tools", `adb${exe}`))
        ? `Android SDK Platform-Tools are missing from ${sdkRoot}.`
        : !exists(NodePath.join(sdkRoot, "emulator", `emulator${exe}`))
          ? `Android Emulator is missing from ${sdkRoot}.`
          : null;

  return [
    { platform: "ios", available: iosReason === null, reason: iosReason },
    { platform: "android", available: androidReason === null, reason: androidReason },
  ];
};

export const makeLocalDeviceHost = (options: LocalDeviceHostOptions): DeviceHostOperations => {
  const sdkRoot = androidSdkRoot(options.env);
  const pathEntries = [
    ...(sdkRoot === null
      ? []
      : [NodePath.join(sdkRoot, "platform-tools"), NodePath.join(sdkRoot, "emulator")]),
    ...devicePathEntries(options.env),
  ];
  const which = makeWhich(pathEntries);
  const hostEnv: DeviceEnvironment = {
    ...options.env,
    PATH: pathEntries.join(NodePath.delimiter),
    ...(sdkRoot === null ? {} : { ANDROID_HOME: sdkRoot }),
  };
  const run = makeLocalRunner(hostEnv);
  const deviceDir = NodePath.join(options.dataDir, "device");
  const hubStatePath = NodePath.join(deviceDir, "hub.json");
  const agentStateDir = NodePath.join(deviceDir, "agent-device");
  const lock = Semaphore.makeUnsafe(1);

  let hub: LocalHubProcess | null = null;
  let agent: { readonly endpoint: AgentDeviceEndpoint; readonly tool: DeviceToolPaths } | null =
    null;
  let hubTool: DeviceToolPaths | null = null;
  let nodePath: string | null = null;
  let status: DeviceHostStatus = "idle";
  let error: string | null = null;
  let stopping = false;

  const platforms = () => detectLocalPlatforms(options.platform, sdkRoot, which);

  const setStatus = (next: DeviceHostStatus, detail: string | null = null) => {
    status = next;
    error = detail;
    options.onChange();
  };

  const summary = Effect.sync((): DeviceHostSummary => {
    const available = platforms();
    const anyAvailable = available.some((entry) => entry.available);

    return {
      id: LOCAL_DEVICE_HOST_ID,
      kind: "local",
      label: "This computer",
      status: anyAvailable ? status : "unavailable",
      platforms: available,
      ...(error === null ? {} : { error }),
      toolVersions: inspectToolVersions(options.dataDir, {
        hub: hub === null ? null : HUB_TOOL.version,
        agent: agent === null ? null : AGENT_DEVICE_TOOL.version,
      }),
    };
  });

  const fail = (step: string) => (cause: unknown) =>
    new DeviceHostError({ hostId: LOCAL_DEVICE_HOST_ID, step, detail: errorText(cause) });

  const toReady = (
    current: LocalHubProcess,
    node: string,
    tool: DeviceToolPaths,
  ): DeviceHostReady => {
    const serveSimDist = NodePath.join(
      tool.installDir,
      "node_modules",
      HUB_TOOL.name,
      "vendor",
      "serve-sim",
      "dist",
    );
    const optional = (path: string) => (NodeFS.existsSync(path) ? path : null);

    return {
      nodePath: node,
      hub: { origin: current.origin, token: current.token },
      devices: makeDeviceHubOperations({
        origin: current.origin,
        token: current.token,
        run,
        androidAvailable: Effect.sync(() => platforms()[1]?.available === true),
      }),
      run,
      helpers: {
        serveSimAxSettings: optional(NodePath.join(serveSimDist, "simax", "serve-sim-ax-settings")),
        serveSimCli: optional(NodePath.join(serveSimDist, "serve-sim.js")),
      },
      agentDevice: agent?.endpoint ?? null,
    };
  };

  const supervise = (current: LocalHubProcess) => {
    void current.proc.exited.then((code) => {
      if (hub !== current || stopping) return;
      hub = null;
      setStatus(
        "failed",
        `The device hub exited unexpectedly (code ${code}). Open a device to restart it.`,
      );
    });
  };

  const ensureHub = Effect.fn("LocalDeviceHost.ensureHub")(function* (node: string) {
    const manager = resolvePackageManager(which);
    const tool = yield* ensureTool(options.dataDir, HUB_TOOL, run, manager).pipe(
      Effect.mapError(fail("installing expo-device-hub")),
    );
    hubTool = tool;
    if (hub !== null && hub.proc.exitCode === null) return { hub, tool };

    const entryPath = tool.entryPath;
    const spawned = yield* Effect.tryPromise({
      try: () =>
        spawnLocalHub({
          nodePath: node,
          entryPath,
          stateDir: NodePath.join(deviceDir, "hub"),
          statePath: hubStatePath,
          env: hostEnv,
          androidOnly: options.platform !== "darwin",
        }),
      catch: fail("starting expo-device-hub"),
    });
    hub = spawned;
    supervise(spawned);

    return { hub: spawned, tool };
  });

  const syncAgent = Effect.fn("LocalDeviceHost.syncAgent")(function* (
    node: string,
    wanted: boolean,
  ) {
    if (!wanted) {
      if (agent === null) return;
      const previous = agent;
      agent = null;
      yield* stopAgentDaemon({
        nodePath: node,
        entryPath: previous.tool.entryPath,
        stateDir: agentStateDir,
        env: hostEnv,
      }).pipe(Effect.ignore);
      return;
    }
    if (agent !== null) return;

    const tool = yield* ensureTool(
      options.dataDir,
      AGENT_DEVICE_TOOL,
      run,
      resolvePackageManager(which),
    ).pipe(Effect.mapError(fail("installing agent-device")));
    const endpoint = yield* startAgentDaemon({
      nodePath: node,
      entryPath: tool.entryPath,
      stateDir: agentStateDir,
      env: hostEnv,
    }).pipe(Effect.mapError(fail("starting the agent-device daemon")));
    agent = { endpoint, tool };
  });

  const start: DeviceHostOperations["start"] = (startOptions) =>
    lock.withPermit(
      Effect.gen(function* () {
        stopping = false;
        const available = platforms();
        if (!available.some((entry) => entry.available)) {
          return yield* new DeviceHostError({
            hostId: LOCAL_DEVICE_HOST_ID,
            step: "checking platforms",
            detail: available.map((entry) => entry.reason).join(" "),
          });
        }
        nodePath = resolveNodeExecutable(which);
        if (nodePath === null) {
          return yield* new DeviceHostError({
            hostId: LOCAL_DEVICE_HOST_ID,
            step: "finding Node.js",
            detail:
              "Node.js 22 or newer must be on PATH to run the device hub. Install it from nodejs.org, then retry.",
          });
        }
        const node = nodePath;
        if (hub === null) setStatus("starting");
        const started = yield* ensureHub(node);
        yield* syncAgent(node, startOptions.agent);
        setStatus("ready");

        return toReady(started.hub, node, started.tool);
      }).pipe(Effect.tapError((cause) => Effect.sync(() => setStatus("failed", cause.message)))),
    );

  const current = Effect.sync(() =>
    hub === null || nodePath === null || hubTool === null || hub.proc.exitCode !== null
      ? null
      : toReady(hub, nodePath, hubTool),
  );

  const stop = lock.withPermit(
    Effect.gen(function* () {
      stopping = true;
      const node = nodePath;
      if (node !== null) yield* syncAgent(node, false).pipe(Effect.ignore);
      const previous = hub;
      hub = null;
      if (previous !== null) yield* Effect.promise(() => stopLocalHub(previous, hubStatePath));
      if (status !== "idle") setStatus("idle");
    }),
  );

  return {
    id: LOCAL_DEVICE_HOST_ID,
    kind: "local",
    label: "This computer",
    summary,
    start,
    current,
    stop,
  };
};
