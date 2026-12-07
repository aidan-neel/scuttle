import type { DesktopBackendMode, DesktopRuntimeState, DesktopWslDistro } from "@scuttle/contracts";
import {
  pickDefaultAvailableDistro,
  readRuntimePreference,
  resolveDesiredRuntimeMode,
  writeRuntimePreference,
} from "./runtimePreference.ts";
import type { RunningDesktopServer } from "./serverProcess.ts";
import { listWslDistros } from "./wslDistros.ts";

export interface DesktopRuntimeController {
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

export interface RuntimeWatchdogOptions {
  readonly intervalMs: number;
  readonly retryMs: number;
  readonly failuresBeforeRestart: number;
}

export type RuntimeEvent =
  | { readonly kind: "backend-unhealthy"; readonly detail: string }
  | { readonly kind: "backend-restarted"; readonly url: string; readonly attempt: number }
  | { readonly kind: "backend-restart-failed"; readonly detail: string; readonly attempt: number };

const DEFAULT_WATCHDOG: RuntimeWatchdogOptions = {
  intervalMs: 4_000,
  retryMs: 1_000,
  failuresBeforeRestart: 3,
};
const HEALTH_CHECK_TIMEOUT_MS = 2_500;
const RESTART_BACKOFF_BASE_MS = 250;
const RESTART_BACKOFF_MAX_MS = 15_000;
const HEALTHY_RESET_MS = 60_000;

export const restartDelayMs = (attempt: number): number =>
  Math.min(RESTART_BACKOFF_MAX_MS, RESTART_BACKOFF_BASE_MS * 2 ** attempt);

export const checkServerHealth = async (url: string): Promise<boolean> => {
  try {
    const response = await fetch(`${url.replace(/\/+$/, "")}/api/health`, {
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const createDesktopRuntimeController = (options: {
  readonly platform: string;
  readonly userDataDir: string;
  readonly buildDefaultWslDistro?: string | null;
  readonly startLocalServer: () => Promise<RunningDesktopServer>;
  readonly startWslServer: (distro: string) => Promise<RunningDesktopServer>;
  readonly listDistros?: () => Promise<ReadonlyArray<DesktopWslDistro>>;
  readonly healthCheck?: (url: string) => Promise<boolean>;
  readonly watchdog?: RuntimeWatchdogOptions;
  readonly onEvent?: (event: RuntimeEvent) => void;
  readonly onNavigate: (nextUrl: string) => void;
}): DesktopRuntimeController => {
  const listDistrosFn = options.listDistros ?? listWslDistros;
  const healthCheck = options.healthCheck ?? checkServerHealth;
  const watchdog = options.watchdog ?? DEFAULT_WATCHDOG;
  const listeners = new Set<(state: DesktopRuntimeState) => void>();
  let activeServer: RunningDesktopServer | null = null;
  let detachActive: (() => void) | null = null;
  let stopped = false;
  let recovering = false;
  let restartAttempt = 0;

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

  const detachWatch = () => {
    detachActive?.();
    detachActive = null;
  };

  const isCurrent = (server: RunningDesktopServer) =>
    !stopped && !state.switching && activeServer === server;

  const restart = async (
    failed: RunningDesktopServer,
    mode: DesktopBackendMode,
    distro: string | null,
  ) => {
    await failed.stop();

    while (isCurrent(failed)) {
      const attempt = restartAttempt;
      restartAttempt += 1;
      await Bun.sleep(restartDelayMs(attempt));
      if (!isCurrent(failed)) return;

      try {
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
        options.onEvent?.({ kind: "backend-restarted", url: restarted.url, attempt });
        if (restarted.url !== failed.url) options.onNavigate(restarted.url);
        return;
      } catch (error) {
        const detail = errorMessage(error);
        options.onEvent?.({ kind: "backend-restart-failed", detail, attempt });
        emitState({ error: `${detail} Retrying…` });
      }
    }
  };

  const recover = (
    failed: RunningDesktopServer,
    mode: DesktopBackendMode,
    distro: string | null,
    detail: string,
  ) => {
    if (recovering || !isCurrent(failed)) return;

    recovering = true;
    detachWatch();
    options.onEvent?.({ kind: "backend-unhealthy", detail });
    emitState({ error: `${detail} Restarting the backend…` });
    void restart(failed, mode, distro).finally(() => {
      recovering = false;
    });
  };

  const watchHealth = (
    server: RunningDesktopServer,
    mode: DesktopBackendMode,
    distro: string | null,
  ) => {
    const attachedAt = Date.now();
    let failures = 0;
    let watching = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      timer = setTimeout(probe, delayMs);
      timer.unref?.();
    };

    const probe = async () => {
      const healthy = await healthCheck(server.url);
      if (!watching || !isCurrent(server)) return;

      if (healthy) {
        failures = 0;
        if (Date.now() - attachedAt >= HEALTHY_RESET_MS) restartAttempt = 0;
        schedule(watchdog.intervalMs);
        return;
      }

      failures += 1;
      if (failures >= watchdog.failuresBeforeRestart) {
        recover(server, mode, distro, `${server.url} stopped answering health checks.`);
        return;
      }

      schedule(watchdog.retryMs);
    };

    schedule(watchdog.intervalMs);

    return () => {
      watching = false;
      clearTimeout(timer);
    };
  };

  const attachServer = (
    server: RunningDesktopServer | null,
    mode: DesktopBackendMode,
    distro: string | null,
  ) => {
    detachWatch();
    activeServer = server;
    if (server === null) return;

    const stopWatchdog = watchHealth(server, mode, distro);
    const stopExitWatch = server.onUnexpectedExit?.((detail) => {
      recover(server, mode, distro, detail);
    });
    detachActive = () => {
      stopWatchdog();
      stopExitWatch?.();
    };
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
        error: errorMessage(err),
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
    detachWatch();
    const previousServer = activeServer;
    activeServer = null;
    restartAttempt = 0;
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
      detachWatch();
      listeners.clear();
      const serverToStop = activeServer;
      activeServer = null;
      if (serverToStop !== null) await serverToStop.stop();
    },
  };
};
