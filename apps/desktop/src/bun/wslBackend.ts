import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  parseServerReadyLine,
  type RunningDesktopServer,
  type StopSignal,
  spawnManagedScuttleServer,
} from "./serverProcess.ts";
import {
  buildRuntimeCacheLines,
  computeRuntimeCacheKey,
  runtimeCacheKeyInputs,
} from "./wslRuntimeCache.ts";

export const parseWslServerReadyLine = parseServerReadyLine;

const resolveWslChannelFolder = (channel: string): string =>
  channel === "dev" ? "scuttle-dev" : channel === "canary" ? "scuttle-canary" : "scuttle";

const shQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

const FORWARDED_ENV_KEYS = ["DO_NOT_TRACK", "SCUTTLE_TELEMETRY"] as const;

const forwardedEnvExports = (env: Readonly<Record<string, string | undefined>> = {}) =>
  FORWARDED_ENV_KEYS.flatMap((key) => {
    const value = env[key];

    return value === undefined ? [] : [`export ${key}=${shQuote(value)}`];
  });

export const buildWslServerLaunchScript = (options: {
  readonly serverScriptWin: string;
  readonly webDistWin?: string;
  readonly skillsRootWin?: string;
  readonly channel: string;
  readonly preferredPort: number;
  readonly runtimeCacheKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): string => {
  const channelFolder = resolveWslChannelFolder(options.channel);
  const { webDistWin, skillsRootWin } = options;
  const hasWebDist = webDistWin !== undefined;
  const hasSkillsRoot = skillsRootWin !== undefined;
  const lines = [
    "set -eu",
    'for dir in "$HOME/.bun/bin" "$HOME/.local/bin" "$HOME/.opencode/bin" "$HOME/.cargo/bin" "$HOME/.npm-global/bin"; do',
    '  if [ -d "$dir" ]; then case ":$PATH:" in *":$dir:"*) ;; *) PATH="$dir:$PATH" ;; esac; fi',
    "done",
    "export PATH",
    'BUN_BIN="$(command -v bun 2>/dev/null || true)"',
    'for candidate in "$HOME/.bun/bin/bun" "/usr/local/bin/bun" "$HOME/.local/bin/bun"; do',
    '  if [ -z "$BUN_BIN" ] && [ -x "$candidate" ]; then BUN_BIN="$candidate"; fi',
    "done",
    'if [ -z "$BUN_BIN" ]; then',
    '  echo "Bun runtime not found in this WSL distro. Install Bun (curl -fsSL https://bun.sh/install | bash) and try again." >&2',
    "  exit 127",
    "fi",
    'echo "SCUTTLE_SERVER_PID $$"',
    `SERVER_SCRIPT="$(wslpath -u ${shQuote(options.serverScriptWin)})"`,
    ...(webDistWin === undefined ? [] : [`WEB_DIST="$(wslpath -u ${shQuote(webDistWin)})"`]),
    ...(skillsRootWin === undefined
      ? []
      : [`ASTACK_DIR="$(wslpath -u ${shQuote(skillsRootWin)})"`]),
    ...(options.runtimeCacheKey === undefined
      ? []
      : buildRuntimeCacheLines({
          channelFolder,
          key: options.runtimeCacheKey,
          hasWebDist,
          hasSkillsRoot,
        })),
    'export SCUTTLE_HOST="127.0.0.1"',
    `export SCUTTLE_PORT="${options.preferredPort}"`,
    'export SCUTTLE_PORT_FALLBACK="1"',
    `export SCUTTLE_DB_PATH="$HOME/.local/share/${channelFolder}/state.sqlite"`,
    'export SCUTTLE_SEED_CWD_PROJECT="0"',
    'export SCUTTLE_EXIT_ON_STDIN_EOF="1"',
    ...(hasWebDist ? ['export SCUTTLE_WEB_DIST_DIR="$WEB_DIST"'] : []),
    ...(hasSkillsRoot ? ['export SCUTTLE_ASTACK_DIR="$ASTACK_DIR"'] : []),
    ...forwardedEnvExports(options.env),
    'cd "$HOME" 2>/dev/null || true',
    'exec "$BUN_BIN" "$SERVER_SCRIPT"',
  ];
  return lines.join("\n");
};

// Using --exec bypasses WSL's outer shell so Windows CreateProcessW quoting and
// outer-shell $VAR expansion never mangle the multiline launch script.
export const buildWslSpawnArgs = (distro: string, script: string): ReadonlyArray<string> => {
  const encoded = Buffer.from(script, "utf8").toString("base64");
  return [
    "wsl.exe",
    "-d",
    distro,
    "--exec",
    "bash",
    "-lc",
    `eval "$(printf '%s' '${encoded}' | base64 -d)"`,
  ];
};

const WSL_SIGNAL_TIMEOUT_MS = 1_500;

export const buildWslSignalArgs = (
  distro: string,
  pid: number,
  signal: StopSignal,
): ReadonlyArray<string> => [
  "wsl.exe",
  "-d",
  distro,
  "--exec",
  "sh",
  "-c",
  'kill -s "$1" "$2"',
  "sh",
  signal.slice(3),
  `${pid}`,
];

export const signalWslProcess = async (
  distro: string,
  pid: number,
  signal: StopSignal,
): Promise<void> => {
  const proc = Bun.spawn([...buildWslSignalArgs(distro, pid, signal)], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    windowsHide: true,
    timeout: WSL_SIGNAL_TIMEOUT_MS,
  });
  await proc.exited;
};

export const resolveBundledWslServerScript = (): string | undefined => {
  const candidates = [
    NodePath.resolve(import.meta.dir, "../wsl-server/server.mjs"),
    NodePath.resolve(NodePath.dirname(process.execPath), "../Resources/app/wsl-server/server.mjs"),
  ];
  return candidates.find((candidate) => NodeFS.existsSync(candidate));
};

export const startWslScuttleServer = async (options: {
  readonly distro: string;
  readonly serverScriptWin: string;
  readonly webDistWin?: string;
  readonly skillsRootWin?: string;
  readonly channel: string;
  readonly preferredPort: number;
  readonly logDir?: string;
}): Promise<RunningDesktopServer> => {
  const runtimeCacheKey = computeRuntimeCacheKey(runtimeCacheKeyInputs(options));
  const script = buildWslServerLaunchScript({
    ...options,
    ...omitUndefined({ runtimeCacheKey }),
    env: process.env,
  });
  return spawnManagedScuttleServer({
    cmd: buildWslSpawnArgs(options.distro, script),
    label: `Scuttle server in WSL (${options.distro})`,
    logDir: options.logDir,
    signalServerPid: (pid, signal) => signalWslProcess(options.distro, pid, signal),
  });
};
