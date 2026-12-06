import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopBackendMode, DesktopRuntimeState, DesktopWslDistro } from "@scuttle/contracts";
import {
  parseServerReadyLine,
  type RunningDesktopServer,
  spawnManagedScuttleServer,
} from "./serverProcess.ts";

export type { RunningDesktopServer };

interface DesktopRuntimePreference {
  readonly mode: DesktopBackendMode;
  readonly wslDistro: string | null;
}

interface DesktopRuntimeController {
  readonly getState: () => DesktopRuntimeState;
  readonly getServerUrl: () => string;
  readonly subscribe: (listener: (state: DesktopRuntimeState) => void) => () => void;
  readonly startInitial: () => Promise<void>;
  readonly setPreference: (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => Promise<DesktopRuntimeState>;
  readonly stop: () => Promise<void>;
}

const RUNTIME_PREF_FILENAME = "desktop-runtime.json";
const IGNORED_WSL_DISTROS = new Set(["docker-desktop", "docker-desktop-data"]);
const MAX_AUTO_RESTARTS_PER_WINDOW = 5;
const AUTO_RESTART_WINDOW_MS = 60_000;
const AUTO_RESTART_BACKOFF_MS = 400;

export const parseWslServerReadyLine = parseServerReadyLine;

const decodeWslOutput = (rawBytes: Uint8Array | string): string => {
  if (typeof rawBytes === "string") return rawBytes.replace(/^\uFEFF/, "").replaceAll("\u0000", "");
  if (rawBytes.length >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xfe) {
    return Buffer.from(rawBytes.subarray(2)).toString("utf16le").replaceAll("\u0000", "");
  }
  if (
    rawBytes.length >= 3 &&
    rawBytes[0] === 0xef &&
    rawBytes[1] === 0xbb &&
    rawBytes[2] === 0xbf
  ) {
    return Buffer.from(rawBytes.subarray(3)).toString("utf8").replaceAll("\u0000", "");
  }
  const sampleLimit = Math.min(rawBytes.length, 64);
  let looksUtf16Le = false;
  for (let i = 1; i < sampleLimit; i += 2) {
    if (rawBytes[i] === 0x00 && rawBytes[i - 1] !== 0x00) {
      looksUtf16Le = true;
      break;
    }
  }
  return Buffer.from(rawBytes)
    .toString(looksUtf16Le ? "utf16le" : "utf8")
    .replace(/^\uFEFF/, "")
    .replaceAll("\u0000", "");
};

export const parseWslListVerbose = (
  rawBytes: Uint8Array | string,
): ReadonlyArray<DesktopWslDistro> => {
  const distros: DesktopWslDistro[] = [];
  for (const rawLine of decodeWslOutput(rawBytes).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\*)?\s*(.+?)\s+(\S+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    const name = match[2]!.trim();
    const version = Number.parseInt(match[4]!, 10);
    if (!name || !Number.isFinite(version) || version <= 0) continue;
    if (IGNORED_WSL_DISTROS.has(name.toLowerCase())) continue;
    distros.push({ name, isDefault: match[1] === "*", state: match[3]!.trim(), version });
  }
  return distros;
};

export const readRuntimePreference = (userDataDir: string): DesktopRuntimePreference | null => {
  const filePath = NodePath.join(userDataDir, RUNTIME_PREF_FILENAME);
  if (!NodeFS.existsSync(filePath)) return null;
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(filePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !("mode" in parsed)) return null;
    if (parsed.mode !== "local" && parsed.mode !== "wsl") return null;
    const rawDistro = "wslDistro" in parsed ? parsed.wslDistro : null;
    const wslDistro = typeof rawDistro === "string" && rawDistro.trim() ? rawDistro.trim() : null;
    return { mode: parsed.mode, wslDistro };
  } catch {
    return null;
  }
};

export const writeRuntimePreference = (
  userDataDir: string,
  preference: DesktopRuntimePreference,
): void => {
  NodeFS.mkdirSync(userDataDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(userDataDir, RUNTIME_PREF_FILENAME),
    JSON.stringify({ mode: preference.mode, wslDistro: preference.wslDistro }, null, 2),
    "utf8",
  );
};

const pickDefaultAvailableDistro = (distros: ReadonlyArray<DesktopWslDistro>): string | null =>
  distros.find((d) => d.isDefault)?.name ?? distros[0]?.name ?? null;

export const resolveDesiredRuntimeMode = (input: {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly savedPreference: DesktopRuntimePreference | null;
  readonly buildDefaultWslDistro?: string | null;
  readonly availableDistros: ReadonlyArray<DesktopWslDistro>;
}): DesktopRuntimePreference => {
  if (input.platform !== "win32") return { mode: "local", wslDistro: null };
  const defaultAvailable = pickDefaultAvailableDistro(input.availableDistros);
  const envMode = input.env.SCUTTLE_RUNTIME_MODE?.trim().toLowerCase();
  const envDistro = input.env.SCUTTLE_WSL_DISTRO?.trim() || null;
  const buildDistro = input.buildDefaultWslDistro?.trim() || null;
  const fallbackDistro = envDistro ?? input.savedPreference?.wslDistro ?? defaultAvailable;

  if (envMode === "local") return { mode: "local", wslDistro: fallbackDistro };
  if (envMode === "wsl") {
    return {
      mode: "wsl",
      wslDistro: envDistro ?? input.savedPreference?.wslDistro ?? buildDistro ?? defaultAvailable,
    };
  }
  if (input.savedPreference !== null)
    return { mode: input.savedPreference.mode, wslDistro: fallbackDistro };
  if (buildDistro !== null && input.availableDistros.some((d) => d.name === buildDistro)) {
    return { mode: "wsl", wslDistro: envDistro ?? buildDistro };
  }
  return { mode: "local", wslDistro: envDistro ?? defaultAvailable };
};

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

const listWslDistros = async (): Promise<ReadonlyArray<DesktopWslDistro>> => {
  if (process.platform !== "win32") return [];
  try {
    const proc = Bun.spawn(["wsl.exe", "-l", "-v"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
    });
    const [rawBytes, exitCode] = await Promise.all([
      new Response(proc.stdout).bytes(),
      proc.exited,
    ]);
    return exitCode === 0 ? parseWslListVerbose(rawBytes) : [];
  } catch {
    return [];
  }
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

export const createDesktopRuntimeController = (options: {
  readonly platform: string;
  readonly userDataDir: string;
  readonly buildDefaultWslDistro?: string | null;
  readonly startLocalServer: () => Promise<RunningDesktopServer>;
  readonly startWslServer: (distro: string) => Promise<RunningDesktopServer>;
  readonly listDistros?: () => Promise<ReadonlyArray<DesktopWslDistro>>;
  readonly onNavigate: (nextUrl: string) => void;
}): DesktopRuntimeController => {
  const listDistrosFn = options.listDistros ?? listWslDistros;
  const listeners = new Set<(state: DesktopRuntimeState) => void>();
  let activeServer: RunningDesktopServer | null = null;
  let unsubscribeExit: (() => void) | null = null;
  let stopped = false;
  let recovering = false;
  const restartTimestamps: number[] = [];

  let state: DesktopRuntimeState = {
    mode: "local",
    activeMode: "local",
    preferredWslDistro: null,
    activeWslDistro: null,
    availableDistros: [],
    wslAvailable: false,
    switching: false,
    error: null,
  };

  const emitState = (patch: Partial<DesktopRuntimeState>): DesktopRuntimeState => {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {}
    }
    return state;
  };

  const detachExitWatch = () => {
    unsubscribeExit?.();
    unsubscribeExit = null;
  };

  const attachServer = (
    server: RunningDesktopServer | null,
    mode: DesktopBackendMode,
    distro: string | null,
  ) => {
    detachExitWatch();
    activeServer = server;
    if (server?.onUnexpectedExit === undefined) return;
    const expectedServer = server;
    unsubscribeExit = server.onUnexpectedExit((detail) => {
      if (stopped || state.switching || recovering || activeServer !== expectedServer) {
        return;
      }
      const now = Date.now();
      while (restartTimestamps.length > 0 && now - restartTimestamps[0]! > AUTO_RESTART_WINDOW_MS) {
        restartTimestamps.shift();
      }
      if (restartTimestamps.length >= MAX_AUTO_RESTARTS_PER_WINDOW) {
        emitState({ error: `${detail} Auto-restart limit reached.` });
        return;
      }
      restartTimestamps.push(now);
      recovering = true;
      void (async () => {
        try {
          await Bun.sleep(AUTO_RESTART_BACKOFF_MS);
          if (stopped || state.switching || activeServer !== expectedServer) return;
          const previousUrl = expectedServer.url;
          const restarted =
            mode === "wsl" && distro !== null
              ? await options.startWslServer(distro)
              : await options.startLocalServer();
          if (stopped || state.switching) {
            await restarted.stop();
            return;
          }
          attachServer(restarted, mode, distro);
          emitState({ error: null });
          if (restarted.url !== previousUrl) {
            options.onNavigate(restarted.url);
          }
        } catch (err) {
          emitState({ error: err instanceof Error ? err.message : String(err) });
        } finally {
          recovering = false;
        }
      })();
    });
  };

  const launchWithFallback = async (
    mode: DesktopBackendMode,
    distro: string | null,
    availableDistros: ReadonlyArray<DesktopWslDistro>,
    navigate: boolean,
  ): Promise<DesktopRuntimeState> => {
    const base = {
      mode,
      preferredWslDistro: distro,
      availableDistros,
      wslAvailable: availableDistros.length > 0,
      switching: false,
    };
    try {
      if (mode === "wsl" && distro === null) {
        throw new Error("No WSL distribution available. Fell back to local Windows backend.");
      }
      const nextServer =
        mode === "wsl" ? await options.startWslServer(distro!) : await options.startLocalServer();
      attachServer(nextServer, mode, mode === "wsl" ? distro : null);
      const next = emitState({
        ...base,
        activeMode: mode,
        activeWslDistro: mode === "wsl" ? distro : null,
        error: null,
      });
      if (navigate) options.onNavigate(nextServer.url);
      return next;
    } catch (err) {
      if (mode !== "wsl") throw err;
      const fallback = await options.startLocalServer().catch(() => null);
      attachServer(fallback, "local", null);
      const next = emitState({
        ...base,
        activeMode: "local",
        activeWslDistro: null,
        error: err instanceof Error ? err.message : String(err),
      });
      if (navigate && fallback !== null) options.onNavigate(fallback.url);
      return next;
    }
  };

  const startInitial = async (): Promise<void> => {
    const availableDistros = options.platform === "win32" ? await listDistrosFn() : [];
    const desired = resolveDesiredRuntimeMode({
      platform: options.platform,
      env: process.env,
      savedPreference: readRuntimePreference(options.userDataDir),
      buildDefaultWslDistro: options.buildDefaultWslDistro,
      availableDistros,
    });
    await launchWithFallback(desired.mode, desired.wslDistro, availableDistros, false);
  };

  const setPreference = async (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }): Promise<DesktopRuntimeState> => {
    if (state.switching) throw new Error("A backend runtime switch is already in progress.");
    const availableDistros = options.platform === "win32" ? await listDistrosFn() : [];
    const wslAvailable = availableDistros.length > 0;
    const requestedDistro = input.wslDistro?.trim() || null;
    const targetDistro =
      input.mode === "wsl"
        ? (requestedDistro ??
          state.preferredWslDistro ??
          pickDefaultAvailableDistro(availableDistros))
        : (requestedDistro ?? state.preferredWslDistro);

    if (input.mode === "wsl" && (options.platform !== "win32" || targetDistro === null)) {
      const error =
        options.platform !== "win32"
          ? "WSL backend is only supported on Windows."
          : "No WSL distribution is installed.";
      return emitState({ availableDistros, wslAvailable, error });
    }

    writeRuntimePreference(options.userDataDir, { mode: input.mode, wslDistro: targetDistro });
    const sameTarget =
      activeServer !== null &&
      state.activeMode === input.mode &&
      (input.mode === "local" || state.activeWslDistro === targetDistro);
    if (sameTarget) {
      return emitState({
        mode: input.mode,
        preferredWslDistro: targetDistro,
        availableDistros,
        wslAvailable,
        switching: false,
        error: null,
      });
    }

    emitState({
      mode: input.mode,
      preferredWslDistro: targetDistro,
      availableDistros,
      wslAvailable,
      switching: true,
      error: null,
    });
    detachExitWatch();
    const previousServer = activeServer;
    activeServer = null;
    if (previousServer !== null) await previousServer.stop();
    return launchWithFallback(input.mode, targetDistro, availableDistros, true);
  };

  return {
    getState: () => state,
    getServerUrl: () => activeServer?.url ?? "",
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    startInitial,
    setPreference,
    stop: async () => {
      stopped = true;
      detachExitWatch();
      listeners.clear();
      const serverToStop = activeServer;
      activeServer = null;
      if (serverToStop !== null) await serverToStop.stop();
    },
  };
};
