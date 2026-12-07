import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DeviceToolVersion, DeviceToolVersions } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { DeviceCommandRunner } from "./DeviceHost.ts";
import { errorText } from "./deviceProcess.ts";

export interface DeviceToolSpec {
  readonly name: string;
  readonly version: string;
  readonly entry: ReadonlyArray<string>;
}

export const HUB_TOOL: DeviceToolSpec = {
  name: "expo-device-hub",
  version: "0.26.2",
  entry: ["dist", "server", "cli.mjs"],
};

export const AGENT_DEVICE_TOOL: DeviceToolSpec = {
  name: "agent-device",
  version: "0.21.47",
  entry: ["bin", "agent-device.mjs"],
};

const INSTALL_TIMEOUT_MS = 10 * 60_000;
const SENTINEL = ".install-complete";
const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/;
const installLock = Semaphore.makeUnsafe(1);

export class DeviceToolchainError extends Schema.TaggedError<DeviceToolchainError>()(
  "DeviceToolchainError",
  { tool: Schema.String, step: Schema.String, detail: Schema.String },
) {
  override get message(): string {
    return `Installing ${this.tool} failed while ${this.step}: ${this.detail}`;
  }
}

export interface DeviceToolPaths {
  readonly installDir: string;
  readonly entryPath: string;
  readonly sentinelPath: string;
}

export const deviceToolPaths = (
  dataDir: string,
  spec: DeviceToolSpec,
  version = spec.version,
): DeviceToolPaths => {
  const installDir = NodePath.join(dataDir, "tools", spec.name, version);

  return {
    installDir,
    entryPath: NodePath.join(installDir, "node_modules", spec.name, ...spec.entry),
    sentinelPath: NodePath.join(installDir, SENTINEL),
  };
};

const readSentinel = (path: string): string | null => {
  try {
    return NodeFS.readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
};

export const isToolInstalled = (paths: DeviceToolPaths, version: string): boolean =>
  readSentinel(paths.sentinelPath) === version && NodeFS.existsSync(paths.entryPath);

export const inspectTool = (
  dataDir: string,
  spec: DeviceToolSpec,
  runningVersion: string | null,
): DeviceToolVersion => {
  let names: ReadonlyArray<string> = [];
  try {
    names = NodeFS.readdirSync(NodePath.join(dataDir, "tools", spec.name));
  } catch {
    names = [];
  }
  const installedVersions = names
    .filter((version) => VERSION_PATTERN.test(version))
    .filter((version) => isToolInstalled(deviceToolPaths(dataDir, spec, version), version))
    .toSorted();

  return { requiredVersion: spec.version, installedVersions, runningVersion };
};

export const inspectToolVersions = (
  dataDir: string,
  running: { readonly hub: string | null; readonly agent: string | null },
): DeviceToolVersions => ({
  hub: inspectTool(dataDir, HUB_TOOL, running.hub),
  agent: inspectTool(dataDir, AGENT_DEVICE_TOOL, running.agent),
});

export type Which = (command: string) => string | null;

export interface PackageManager {
  readonly kind: "npm" | "bun";
  readonly command: string;
}

export const resolvePackageManager = (which: Which): PackageManager | null => {
  const npm = which("npm");
  if (npm !== null) return { kind: "npm", command: npm };
  const bun = which("bun");

  return bun === null ? null : { kind: "bun", command: bun };
};

export const resolveNodeExecutable = (which: Which): string | null => which("node");

export const devicePathEntries = (env: Readonly<Record<string, string | undefined>>) => {
  const home = env.HOME ?? env.USERPROFILE ?? "";
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    home ? NodePath.join(home, ".local", "bin") : "",
    home ? NodePath.join(home, ".bun", "bin") : "",
  ];
  const current = (env.PATH ?? "").split(NodePath.delimiter);

  return [...new Set([...current, ...extra].filter((entry) => entry.length > 0))];
};

export const makeWhich =
  (pathEntries: ReadonlyArray<string>): Which =>
  (command) =>
    Bun.which(command, { PATH: pathEntries.join(NodePath.delimiter) });

const installArgs = (manager: PackageManager, stagingDir: string, spec: DeviceToolSpec) => {
  const target = `${spec.name}@${spec.version}`;

  return manager.kind === "npm"
    ? ["install", "--prefix", stagingDir, "--no-fund", "--no-audit", target]
    : ["add", "--cwd", stagingDir, "--exact", target];
};

const attempt = <A>(spec: DeviceToolSpec, step: string, thunk: () => A) =>
  Effect.try({
    try: thunk,
    catch: (cause) => new DeviceToolchainError({ tool: spec.name, step, detail: errorText(cause) }),
  });

const install = Effect.fn("DeviceToolchain.install")(function* (
  dataDir: string,
  spec: DeviceToolSpec,
  run: DeviceCommandRunner,
  manager: PackageManager | null,
) {
  const paths = deviceToolPaths(dataDir, spec);
  if (isToolInstalled(paths, spec.version)) return paths;

  if (manager === null) {
    return yield* new DeviceToolchainError({
      tool: spec.name,
      step: "finding a package manager",
      detail:
        "Neither npm nor bun is on the server's PATH. Install Node.js 22 or newer (it includes npm), restart Scuttle, then retry.",
    });
  }

  const parentDir = NodePath.dirname(paths.installDir);
  const stagingDir = yield* attempt(spec, "preparing the install directory", () => {
    NodeFS.mkdirSync(parentDir, { recursive: true });
    const dir = NodeFS.mkdtempSync(NodePath.join(parentDir, ".staging-"));
    NodeFS.writeFileSync(
      NodePath.join(dir, "package.json"),
      `${JSON.stringify({ name: "scuttle-device-tool", private: true })}\n`,
    );
    return dir;
  });

  return yield* Effect.gen(function* () {
    const result = yield* run(manager.command, installArgs(manager, stagingDir, spec), {
      timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      return yield* new DeviceToolchainError({
        tool: spec.name,
        step: `running ${manager.kind} (exit code ${result.code})`,
        detail: result.stderr.trim().slice(-2_000) || "No output.",
      });
    }

    const stagedEntry = NodePath.join(stagingDir, "node_modules", spec.name, ...spec.entry);
    if (!NodeFS.existsSync(stagedEntry)) {
      return yield* new DeviceToolchainError({
        tool: spec.name,
        step: "verifying the installed entry point",
        detail: `${stagedEntry} is missing after the install.`,
      });
    }

    yield* attempt(spec, "publishing the install", () => {
      NodeFS.writeFileSync(NodePath.join(stagingDir, SENTINEL), `${spec.version}\n`);
      NodeFS.rmSync(paths.installDir, { recursive: true, force: true });
      NodeFS.renameSync(stagingDir, paths.installDir);
    });

    return paths;
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(stagingDir, { recursive: true, force: true }))),
  );
});

export const ensureTool = (
  dataDir: string,
  spec: DeviceToolSpec,
  run: DeviceCommandRunner,
  manager: PackageManager | null,
) => installLock.withPermit(install(dataDir, spec, run, manager));
