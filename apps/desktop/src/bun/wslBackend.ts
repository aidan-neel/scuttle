import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  parseServerReadyLine,
  type RunningDesktopServer,
  spawnManagedScuttleServer,
} from "./serverProcess.ts";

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
  readonly env?: Readonly<Record<string, string | undefined>>;
}): string => {
  const channelFolder = resolveWslChannelFolder(options.channel);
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
    `SERVER_SCRIPT="$(wslpath -u ${shQuote(options.serverScriptWin)})"`,
    'export SCUTTLE_HOST="127.0.0.1"',
    `export SCUTTLE_PORT="${options.preferredPort}"`,
    'export SCUTTLE_PORT_FALLBACK="1"',
    `export SCUTTLE_DB_PATH="$HOME/.local/share/${channelFolder}/state.sqlite"`,
    'export SCUTTLE_SEED_CWD_PROJECT="0"',
    'export SCUTTLE_EXIT_ON_STDIN_EOF="1"',
    ...(options.webDistWin !== undefined
      ? [`export SCUTTLE_WEB_DIST_DIR="$(wslpath -u ${shQuote(options.webDistWin)})"`]
      : []),
    ...(options.skillsRootWin !== undefined
      ? [`export SCUTTLE_ASTACK_DIR="$(wslpath -u ${shQuote(options.skillsRootWin)})"`]
      : []),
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
  const script = buildWslServerLaunchScript({ ...options, env: process.env });
  return spawnManagedScuttleServer({
    cmd: buildWslSpawnArgs(options.distro, script),
    label: `Scuttle server in WSL (${options.distro})`,
    logDir: options.logDir,
  });
};
