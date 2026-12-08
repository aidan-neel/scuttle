import type { DesktopReleaseTrack, DesktopUpdateState } from "@scuttle/contracts";
import type { UpdateStatusEntry } from "electrobun/bun";
import type { DirectCheck, DirectUpdater } from "./directUpdater.ts";

const BUSY_STATUSES: ReadonlySet<DesktopUpdateState["status"]> = new Set([
  "checking",
  "downloading",
  "ready",
  "applying",
]);
const NATIVE_DOWNLOAD_STATUSES: ReadonlySet<string> = new Set([
  "download-starting",
  "downloading",
  "downloading-patch",
  "applying-patch",
  "downloading-full-bundle",
  "download-progress",
  "decompressing",
]);
const DEFAULT_INITIAL_CHECK_DELAY_MS = 4_000;
const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

interface NativeLocalUpdateInfo {
  readonly version: string;
  readonly hash: string;
  readonly baseUrl: string;
  readonly channel: string;
  readonly name: string;
  readonly identifier: string;
}

interface NativeUpdateInfo {
  readonly version: string;
  readonly hash: string;
  readonly updateAvailable: boolean;
  readonly updateReady: boolean;
  readonly error: string;
}

export interface NativeElectrobunUpdater {
  readonly getLocalInfo: () => Promise<NativeLocalUpdateInfo>;
  readonly checkForUpdate: () => Promise<NativeUpdateInfo>;
  readonly downloadUpdate: () => Promise<void>;
  readonly applyUpdate: () => Promise<void>;
  readonly onStatusChange: (listener: ((entry: UpdateStatusEntry) => void) | null) => void;
}

export interface DesktopUpdaterController {
  readonly getState: () => DesktopUpdateState;
  readonly checkForUpdate: (options?: {
    readonly background?: boolean;
  }) => Promise<DesktopUpdateState>;
  readonly downloadUpdate: () => Promise<DesktopUpdateState>;
  readonly applyUpdate: () => Promise<void>;
  readonly setTrack: (track: DesktopReleaseTrack) => Promise<DesktopUpdateState>;
  readonly startBackgroundChecks: (timing?: {
    readonly initialDelayMs?: number;
    readonly intervalMs?: number;
  }) => void;
  readonly subscribe: (listener: (state: DesktopUpdateState) => void) => () => void;
  readonly dispose: () => void;
}

interface DesktopUpdaterOptions {
  readonly appVersion: string;
  readonly channel: string;
  readonly track: DesktopReleaseTrack;
  readonly saveTrack: (track: DesktopReleaseTrack) => void;
  readonly direct: DirectUpdater;
  readonly nativeUpdater?: NativeElectrobunUpdater;
  readonly runApply?: (apply: () => Promise<void>) => Promise<void>;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const nativeProgress = (entry: UpdateStatusEntry): number | undefined => {
  const details = entry.details;
  if (typeof details?.progress === "number") return details.progress;
  const { bytesDownloaded, totalBytes } = details ?? {};
  if (typeof bytesDownloaded !== "number" || typeof totalBytes !== "number" || totalBytes <= 0) {
    return undefined;
  }

  return (bytesDownloaded / totalBytes) * 100;
};

const withoutProgress = ({
  progress: _progress,
  ...rest
}: DesktopUpdateState): DesktopUpdateState => rest;

const clampPercent = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

export const createDesktopUpdater = (options: DesktopUpdaterOptions): DesktopUpdaterController => {
  const { appVersion, channel, direct, nativeUpdater } = options;
  const listeners = new Set<(state: DesktopUpdateState) => void>();
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  let track = options.track;
  let state: DesktopUpdateState = {
    status: "idle",
    currentVersion: appVersion,
    channel,
    track,
    canAutoUpdate: false,
  };
  let source: "native" | "direct" = "direct";
  let nativeFeed: Promise<boolean> | null = null;
  let nativeDownloading = false;
  let checking: Promise<DesktopUpdateState> | null = null;

  const setState = (next: DesktopUpdateState): DesktopUpdateState => {
    state = next;
    for (const listener of listeners) listener(state);

    return state;
  };

  const handleNativeStatus = (entry: UpdateStatusEntry): void => {
    if (!nativeDownloading || !NATIVE_DOWNLOAD_STATUSES.has(entry.status)) return;

    const progress = nativeProgress(entry);
    setState({
      ...state,
      status: "downloading",
      ...(progress === undefined ? {} : { progress: clampPercent(progress) }),
      message: "Downloading update…",
    });
  };

  const resolveNativeFeed = (): Promise<boolean> => {
    nativeFeed ??= (async () => {
      if (nativeUpdater === undefined) return false;
      try {
        const local = await nativeUpdater.getLocalInfo();
        if (local.baseUrl.trim().length === 0) return false;
        nativeUpdater.onStatusChange(handleNativeStatus);
        return true;
      } catch {
        return false;
      }
    })();

    return nativeFeed;
  };

  const base = (checkedAt: string) => ({ currentVersion: appVersion, channel, track, checkedAt });

  const checkNative = async (checkedAt: string): Promise<DesktopUpdateState | null> => {
    if (track !== "stable" || nativeUpdater === undefined || !(await resolveNativeFeed()))
      return null;

    const info = await nativeUpdater.checkForUpdate().catch(() => null);
    if (info === null || info.error) return null;

    source = "native";
    const latestVersion = info.version || appVersion;
    if (info.updateReady) {
      return {
        ...base(checkedAt),
        status: "ready",
        latestVersion,
        canAutoUpdate: true,
        progress: 100,
        message: `Scuttle v${latestVersion} is ready to install.`,
      };
    }
    if (info.updateAvailable) {
      return {
        ...base(checkedAt),
        status: "available",
        latestVersion,
        canAutoUpdate: true,
        message: `Scuttle v${latestVersion} is available.`,
      };
    }

    return {
      ...base(checkedAt),
      status: "up-to-date",
      latestVersion,
      canAutoUpdate: true,
      message: `You're on the latest version (v${appVersion}).`,
    };
  };

  const directState = (result: DirectCheck, checkedAt: string): DesktopUpdateState => {
    const offer = result.switchesTrack
      ? `Scuttle v${result.version} is the latest stable release.`
      : `Scuttle v${result.version} is available.`;
    const message = !result.available
      ? `You're on the latest version (v${appVersion}).`
      : result.canAutoUpdate
        ? offer
        : `${offer} ${result.blocker ?? ""}`.trim();

    return {
      ...base(checkedAt),
      status: result.available ? "available" : "up-to-date",
      latestVersion: result.version,
      canAutoUpdate: result.canAutoUpdate,
      ...(result.switchesTrack ? { switchesTrack: true } : {}),
      releaseUrl: result.releaseUrl,
      ...(result.releaseNotes ? { releaseNotes: result.releaseNotes } : {}),
      message,
    };
  };

  const runCheck = async (background: boolean): Promise<DesktopUpdateState> => {
    const checkedAt = new Date().toISOString();
    const previous = state;
    if (!background) setState({ ...state, status: "checking", message: "Checking for updates…" });

    const native = await checkNative(checkedAt);
    if (native !== null) return setState(native);

    const result = await direct.check(appVersion, track).catch(() => null);
    if (result !== null) {
      source = "direct";
      return setState(directState(result, checkedAt));
    }
    if (background) return setState(previous);

    return setState({
      ...base(checkedAt),
      status: "error",
      canAutoUpdate: false,
      message: "Couldn't check for updates. Check your connection and try again.",
    });
  };

  const checkForUpdate = (opts?: {
    readonly background?: boolean;
  }): Promise<DesktopUpdateState> => {
    if (checking !== null) return checking;
    if (BUSY_STATUSES.has(state.status)) return Promise.resolve(state);

    checking = runCheck(opts?.background === true).finally(() => {
      checking = null;
    });

    return checking;
  };

  const downloadNative = async (): Promise<boolean> => {
    if (nativeUpdater === undefined) return false;

    nativeDownloading = true;
    try {
      await nativeUpdater.downloadUpdate();
      return true;
    } catch {
      return false;
    } finally {
      nativeDownloading = false;
    }
  };

  const downloadDirect = async (): Promise<DesktopUpdateState> => {
    try {
      await direct.download((progress) => {
        setState({ ...state, status: "downloading", progress, message: "Downloading update…" });
      });
    } catch (error) {
      return setState({
        ...withoutProgress(state),
        status: "error",
        message: `Couldn't download the update: ${errorMessage(error)}`,
      });
    }

    return setState({
      ...state,
      status: "ready",
      progress: 100,
      message: "Update downloaded. Restart Scuttle to install it.",
    });
  };

  const switchToDirect = async (): Promise<boolean> => {
    const result = await direct.check(appVersion, track).catch(() => null);
    if (result === null) return false;

    source = "direct";
    setState({ ...directState(result, new Date().toISOString()), status: state.status });

    return result.available && result.canAutoUpdate;
  };

  const downloadUpdate = async (): Promise<DesktopUpdateState> => {
    if (state.status === "ready" || state.status === "downloading") return state;

    setState({ ...state, status: "downloading", progress: 0, message: "Downloading update…" });
    if (source === "native") {
      if (await downloadNative()) {
        return setState({
          ...state,
          status: "ready",
          progress: 100,
          message: "Update downloaded. Restart Scuttle to install it.",
        });
      }
      if (!(await switchToDirect())) {
        return setState({
          ...withoutProgress(state),
          status: "error",
          message: "Couldn't download the update. Check your connection and try again.",
        });
      }
    }

    return downloadDirect();
  };

  const applyUpdate = async (): Promise<void> => {
    if (state.status !== "ready") throw new Error("No update is downloaded yet.");

    const applySource = source;
    const apply =
      applySource === "native" && nativeUpdater !== undefined
        ? () => nativeUpdater.applyUpdate()
        : () => direct.apply();
    setState({ ...state, status: "applying", message: "Restarting to install the update…" });
    try {
      await (options.runApply === undefined ? apply() : options.runApply(apply));
    } catch (error) {
      const message = `Couldn't restart to update: ${errorMessage(error)}`;
      if (applySource === "native") {
        nativeFeed = Promise.resolve(false);
        await switchToDirect();
        setState({ ...state, status: "available", message });
      } else {
        setState({ ...state, status: "ready", message });
      }
      throw error;
    }
  };

  const setTrack = async (next: DesktopReleaseTrack): Promise<DesktopUpdateState> => {
    if (state.status === "downloading" || state.status === "applying") {
      throw new Error("Wait for the current update to finish before switching release tracks.");
    }

    await checking?.catch(() => null);
    options.saveTrack(next);
    track = next;
    source = "direct";
    setState({
      status: "idle",
      currentVersion: appVersion,
      channel,
      track,
      canAutoUpdate: false,
    });

    return checkForUpdate();
  };

  const startBackgroundChecks: DesktopUpdaterController["startBackgroundChecks"] = (timing) => {
    const runInBackground = () => void checkForUpdate({ background: true });
    timers.push(
      setTimeout(runInBackground, timing?.initialDelayMs ?? DEFAULT_INITIAL_CHECK_DELAY_MS),
      setInterval(runInBackground, timing?.intervalMs ?? DEFAULT_CHECK_INTERVAL_MS),
    );
  };

  return {
    getState: () => state,
    checkForUpdate,
    downloadUpdate,
    applyUpdate,
    setTrack,
    startBackgroundChecks,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      for (const timer of timers.splice(0)) clearTimeout(timer);
      listeners.clear();
      try {
        nativeUpdater?.onStatusChange(null);
      } catch {
        // The native updater may already be shut down.
      }
    },
  };
};
