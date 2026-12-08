import type { DesktopBackendMode, DesktopRuntimeState, DesktopWslDistro } from "@scuttle/contracts";
import {
  pickDefaultAvailableDistro,
  readRuntimePreference,
  resolveDesiredRuntimeMode,
  startsLocalWithoutDistros,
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
  readonly suspend: () => Promise<void>;
  readonly resume: () => Promise<void>;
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
const RESUME_GAP_MS = 10_000;
const RESUME_GRACE_MS = 30_000;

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
  readonly now?: () => number;
  readonly onEvent?: (event: RuntimeEvent) => void;
  readonly onNavigate: (nextUrl: string) => void;
}): DesktopRuntimeController => {
  const listDistrosFn = options.listDistros ?? (() => listWslDistros());
  const healthCheck = options.healthCheck ?? checkServerHealth;
  const watchdog = options.watchdog ?? DEFAULT_WATCHDOG;
  const now = options.now ?? Date.now;
  const listeners = new Set<(state: DesktopRuntimeState) => void>();
  const operations = new Set<Promise<unknown>>();
  const sleepers = new Set<() => void>();
  let activeServer: RunningDesktopServer | null = null;
  let detachActive: (() => void) | null = null;
  let stopped = false;
  let suspended = false;
  let recoveringServer: RunningDesktopServer | null = null;
  let switchRequested = false;
  let restartAttempt = 0;
  let generation = 0;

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

  const track = <T>(operation: Promise<T>): Promise<T> => {
    operations.add(operation);
    void operation.catch(() => {}).finally(() => operations.delete(operation));
    return operation;
  };

  const backoff = (ms: number) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        sleepers.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      sleepers.add(wake);
    });

  const detachWatch = () => {
    detachActive?.();
    detachActive = null;
  };

  const isRunning = () => !stopped && !suspended;

  const isCurrent = (server: RunningDesktopServer) =>
    isRunning() && !state.switching && activeServer === server;

  const startServer = (mode: DesktopBackendMode, distro: string | null) =>
    mode === "wsl" && distro !== null ? options.startWslServer(distro) : options.startLocalServer();

  const relaunch = async (input: {
    readonly mode: DesktopBackendMode;
    readonly distro: string | null;
    readonly previousUrl: string | null;
    readonly wanted: () => boolean;
  }) => {
    while (input.wanted()) {
      const attempt = restartAttempt;
      restartAttempt += 1;
      await backoff(restartDelayMs(attempt));
      if (!input.wanted()) return;

      try {
        const server = await startServer(input.mode, input.distro);
        if (!input.wanted()) {
          await server.stop();
          return;
        }

        attachServer(server, input.mode, input.distro);
        emitState({ activeMode: input.mode, activeWslDistro: input.distro, error: null });
        options.onEvent?.({ kind: "backend-restarted", url: server.url, attempt });
        if (server.url !== input.previousUrl) options.onNavigate(server.url);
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
    hung: boolean,
  ) => {
    if (recoveringServer === failed || !isCurrent(failed)) return;

    recoveringServer = failed;
    detachWatch();
    options.onEvent?.({ kind: "backend-unhealthy", detail });
    emitState({ error: `${detail} Restarting the backend…` });
    const wanted = () => isCurrent(failed);
    void track(
      failed
        .stop({ hung })
        .then(() => relaunch({ mode, distro, previousUrl: failed.url, wanted }))
        .finally(() => {
          if (recoveringServer === failed) recoveringServer = null;
        }),
    );
  };

  const watchHealth = (
    server: RunningDesktopServer,
    mode: DesktopBackendMode,
    distro: string | null,
  ) => {
    const attachedAt = now();
    let failures = 0;
    let graceUntil = 0;
    let dueAt = 0;
    let watching = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      dueAt = now() + delayMs;
      timer = setTimeout(probe, delayMs);
      timer.unref?.();
    };

    // Timers do not fire while the machine sleeps, so a probe that runs far past its due time
    // means the host was suspended and the backend needs a moment to wake before it is judged.
    const probe = async () => {
      const startedAt = now();
      const healthy = await healthCheck(server.url);
      if (!watching || !isCurrent(server)) return;

      const finishedAt = now();
      const resumed =
        startedAt - dueAt > RESUME_GAP_MS ||
        finishedAt - startedAt > HEALTH_CHECK_TIMEOUT_MS + RESUME_GAP_MS;
      if (resumed) {
        failures = 0;
        graceUntil = finishedAt + RESUME_GRACE_MS;
      }

      if (healthy) {
        failures = 0;
        if (finishedAt - attachedAt >= HEALTHY_RESET_MS) restartAttempt = 0;
        schedule(watchdog.intervalMs);
        return;
      }

      if (finishedAt >= graceUntil) failures += 1;
      if (failures >= watchdog.failuresBeforeRestart) {
        recover(server, mode, distro, `${server.url} stopped answering health checks.`, true);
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
      recover(server, mode, distro, detail, false);
    });
    detachActive = () => {
      stopWatchdog();
      stopExitWatch?.();
    };
  };

  const stopStarted = async (started: Promise<RunningDesktopServer> | undefined) =>
    (await started?.catch(() => null))?.stop();

  const launchWithFallback = async (
    mode: DesktopBackendMode,
    distro: string | null,
    availableDistros: ReadonlyArray<DesktopWslDistro>,
    navigate: boolean,
    started?: Promise<RunningDesktopServer>,
  ): Promise<DesktopRuntimeState> => {
    if (!isRunning()) {
      await stopStarted(started);
      return state;
    }

    const token = ++generation;
    const isLatest = () => isRunning() && token === generation;
    const base = {
      mode,
      preferredWslDistro: distro,
      availableDistros,
      wslAvailable: availableDistros.length > 0,
      switching: false,
    };

    const settle = async (
      server: RunningDesktopServer,
      activeMode: DesktopBackendMode,
      error: string | null,
    ) => {
      if (!isLatest()) {
        await server.stop();
        return state;
      }

      const activeWslDistro = activeMode === "wsl" ? distro : null;
      attachServer(server, activeMode, activeWslDistro);
      const next = emitState({ ...base, activeMode, activeWslDistro, error });
      if (navigate) options.onNavigate(server.url);

      return next;
    };

    let failure: unknown;
    try {
      if (mode === "wsl" && distro === null) {
        throw new Error("No WSL distribution available. Fell back to local Windows backend.");
      }

      return await settle(await (started ?? startServer(mode, distro)), mode, null);
    } catch (error) {
      failure = error;
    }

    if (mode === "wsl") {
      const fallback = await options.startLocalServer().catch(() => null);
      if (fallback !== null) return settle(fallback, "local", errorMessage(failure));
    }
    if (!isLatest()) return state;

    attachServer(null, "local", null);
    emitState({
      ...base,
      activeMode: "local",
      activeWslDistro: null,
      error: errorMessage(failure),
    });
    const wanted = () => isLatest() && activeServer === null;
    void track(relaunch({ mode: "local", distro: null, previousUrl: null, wanted }));

    throw failure;
  };

  const launchPreferredNow = async (navigate: boolean): Promise<void> => {
    const inputs = {
      platform: options.platform,
      env: process.env,
      savedPreference: readRuntimePreference(options.userDataDir),
      buildDefaultWslDistro: options.buildDefaultWslDistro,
    };
    const distros = options.platform === "win32" ? listDistrosFn() : Promise.resolve([]);
    const startEarly = isRunning() && startsLocalWithoutDistros(inputs);
    const localServer = startEarly ? options.startLocalServer() : undefined;
    // launchWithFallback awaits it; this only keeps an early failure from reading as unhandled.
    void localServer?.catch(() => {});

    const availableDistros = await distros.catch(async (error: unknown) => {
      await stopStarted(localServer);
      throw error;
    });
    const desired = resolveDesiredRuntimeMode({ ...inputs, availableDistros });
    await launchWithFallback(
      desired.mode,
      desired.wslDistro,
      availableDistros,
      navigate,
      localServer,
    );
  };

  const launchPreferred = (navigate: boolean) => track(launchPreferredNow(navigate));

  const startInitial = () => launchPreferred(false);

  const switchTo = async (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }): Promise<DesktopRuntimeState> => {
    const availableDistros = options.platform === "win32" ? await listDistrosFn() : [];
    const wslAvailable = availableDistros.length > 0;
    const requestedDistro = input.wslDistro?.trim() || null;
    const targetDistro =
      input.mode === "wsl"
        ? (requestedDistro ??
          state.preferredWslDistro ??
          pickDefaultAvailableDistro(availableDistros))
        : (requestedDistro ?? state.preferredWslDistro);
    if (!isRunning()) return state;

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
    for (const wake of sleepers) wake();
    const previousServer = activeServer;
    activeServer = null;
    restartAttempt = 0;
    try {
      if (previousServer !== null) await previousServer.stop();
      return await launchWithFallback(input.mode, targetDistro, availableDistros, true);
    } finally {
      if (state.switching) emitState({ switching: false });
    }
  };

  const halt = async () => {
    generation += 1;
    detachWatch();
    for (const wake of sleepers) wake();
    const serverToStop = activeServer;
    activeServer = null;
    await Promise.allSettled([serverToStop?.stop(), ...operations]);
  };

  const suspend = async () => {
    suspended = true;
    await halt();
  };

  const resume = async () => {
    if (stopped || !suspended) return;

    suspended = false;
    await launchPreferred(true);
  };

  const setPreference = async (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }): Promise<DesktopRuntimeState> => {
    if (switchRequested || state.switching) {
      throw new Error("A backend runtime switch is already in progress.");
    }

    switchRequested = true;
    try {
      return await track(switchTo(input));
    } finally {
      switchRequested = false;
    }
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
    suspend,
    resume,
    stop: async () => {
      stopped = true;
      listeners.clear();
      await halt();
    },
  };
};
