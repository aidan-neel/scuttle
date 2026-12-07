import type { DesktopUpdateState } from "@scuttle/contracts";
import type { UpdateStatusEntry } from "electrobun/bun";

const DEFAULT_DESKTOP_UPDATE_REPO = "aidan-neel/scuttle";
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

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
  readonly checkForUpdate: () => Promise<DesktopUpdateState>;
  readonly downloadUpdate: () => Promise<DesktopUpdateState>;
  readonly applyUpdate: () => Promise<void>;
  readonly subscribe: (listener: (state: DesktopUpdateState) => void) => () => void;
  readonly dispose: () => void;
}

interface DesktopUpdaterOptions {
  readonly appVersion: string;
  readonly channel: string;
  readonly repo?: string;
  readonly nativeUpdater?: NativeElectrobunUpdater;
  readonly fetchFn?: typeof fetch;
  readonly runApply?: (apply: () => Promise<void>) => Promise<void>;
}

const compareVersion = (left: string, right: string): number | null => {
  const a = SEMVER_RE.exec(left.trim());
  const b = SEMVER_RE.exec(right.trim());
  if (!a || !b) return null;
  for (const idx of [1, 2, 3] as const) {
    const an = Number(a[idx]);
    const bn = Number(b[idx]);
    if (an !== bn) return an < bn ? -1 : 1;
  }
  const ap = a[4] ?? "";
  const bp = b[4] ?? "";
  if (ap === bp) return 0;
  if (ap === "") return 1;
  if (bp === "") return -1;
  return ap < bp ? -1 : 1;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const fetchGithubDesktopRelease = async (
  repo: string,
  fetchFn: typeof fetch,
): Promise<{
  readonly version: string;
  readonly releaseUrl: string;
  readonly releaseNotes?: string;
} | null> => {
  const cleanRepo = repo.trim().replace(/^\/+|\/+$/gu, "");
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u.test(cleanRepo)) return null;
  try {
    const res = await fetchFn(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
      signal: AbortSignal.timeout(8_000),
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "scuttle-desktop-updater",
      },
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!isRecord(data)) return null;
    const tag = typeof data["tag_name"] === "string" ? data["tag_name"].trim() : "";
    const url = typeof data["html_url"] === "string" ? data["html_url"].trim() : "";
    if (!tag || !url) return null;
    const body = typeof data["body"] === "string" ? data["body"].trim() : "";
    return {
      version: tag.replace(/^v/u, ""),
      releaseUrl: url,
      ...(body.length > 0 ? { releaseNotes: body.slice(0, 1200) } : {}),
    };
  } catch {
    return null;
  }
};

export const createDesktopUpdater = (options: DesktopUpdaterOptions): DesktopUpdaterController => {
  const repo =
    options.repo ?? process.env.SCUTTLE_UPDATE_REPO?.trim() ?? DEFAULT_DESKTOP_UPDATE_REPO;
  const fetchFn = options.fetchFn ?? fetch;
  const listeners = new Set<(state: DesktopUpdateState) => void>();

  let state: DesktopUpdateState = {
    status: "idle",
    currentVersion: options.appVersion,
    channel: options.channel,
    canAutoUpdate: false,
  };

  let nativeBaseUrlChecked = false;
  let hasNativeFeed = false;

  const setState = (next: DesktopUpdateState): DesktopUpdateState => {
    state = next;
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        // Ignore listener errors.
      }
    }
    return state;
  };

  const resolveNativeFeed = async (): Promise<boolean> => {
    if (!options.nativeUpdater) return false;
    if (nativeBaseUrlChecked) return hasNativeFeed;
    nativeBaseUrlChecked = true;
    try {
      const local = await options.nativeUpdater.getLocalInfo();
      hasNativeFeed = typeof local.baseUrl === "string" && local.baseUrl.trim().length > 0;
    } catch {
      hasNativeFeed = false;
    }
    return hasNativeFeed;
  };

  const handleNativeStatus = (entry: UpdateStatusEntry): void => {
    const details = entry.details;
    const progress =
      typeof details?.progress === "number"
        ? Math.max(0, Math.min(100, Math.round(details.progress)))
        : typeof details?.bytesDownloaded === "number" &&
            typeof details?.totalBytes === "number" &&
            details.totalBytes > 0
          ? Math.max(
              0,
              Math.min(100, Math.round((details.bytesDownloaded / details.totalBytes) * 100)),
            )
          : state.progress;

    switch (entry.status) {
      case "checking":
        setState({
          ...state,
          status: "checking",
          message: entry.message || "Checking for updates…",
        });
        break;
      case "downloading":
      case "download-starting":
      case "downloading-patch":
      case "applying-patch":
      case "downloading-full-bundle":
      case "download-progress":
      case "decompressing":
        setState({
          ...state,
          status: "downloading",
          ...(progress !== undefined ? { progress } : {}),
          message: entry.message || "Downloading update…",
        });
        break;
      case "download-complete":
        setState({
          ...state,
          status: "ready",
          progress: 100,
          message: "Update downloaded. Restart to apply.",
        });
        break;
      case "applying":
      case "extracting":
      case "replacing-app":
      case "launching-new-version":
        setState({ ...state, status: "applying", message: entry.message || "Applying update…" });
        break;
      case "error":
        setState({
          ...state,
          status: "error",
          message: details?.errorMessage ?? entry.message ?? "Desktop update failed.",
        });
        break;
      default:
        break;
    }
  };

  if (options.nativeUpdater) {
    try {
      options.nativeUpdater.onStatusChange(handleNativeStatus);
    } catch {
      // Ignore native listener registration failures in dev mode.
    }
  }

  const checkForUpdate = async (): Promise<DesktopUpdateState> => {
    const checkedAt = new Date().toISOString();
    setState({ ...state, status: "checking", message: "Checking for desktop updates…" });

    const useNative = await resolveNativeFeed();
    if (useNative && options.nativeUpdater) {
      try {
        const info = await options.nativeUpdater.checkForUpdate();
        if (info.error) {
          return setState({
            status: "error",
            currentVersion: options.appVersion,
            channel: options.channel,
            canAutoUpdate: true,
            message: info.error,
            checkedAt,
          });
        }
        if (info.updateReady) {
          return setState({
            status: "ready",
            currentVersion: options.appVersion,
            ...(info.version ? { latestVersion: info.version } : {}),
            channel: options.channel,
            canAutoUpdate: true,
            progress: 100,
            message: `Scuttle v${info.version || "latest"} is ready to install.`,
            checkedAt,
          });
        }
        if (info.updateAvailable) {
          return setState({
            status: "available",
            currentVersion: options.appVersion,
            ...(info.version ? { latestVersion: info.version } : {}),
            channel: options.channel,
            canAutoUpdate: true,
            message: `Scuttle v${info.version || "latest"} is available.`,
            checkedAt,
          });
        }
        return setState({
          status: "up-to-date",
          currentVersion: options.appVersion,
          latestVersion: info.version || options.appVersion,
          channel: options.channel,
          canAutoUpdate: true,
          message: "Desktop app is up to date.",
          checkedAt,
        });
      } catch (err) {
        return setState({
          status: "error",
          currentVersion: options.appVersion,
          channel: options.channel,
          canAutoUpdate: true,
          message: err instanceof Error ? err.message : String(err),
          checkedAt,
        });
      }
    }

    const release = await fetchGithubDesktopRelease(repo, fetchFn);
    if (release === null) {
      return setState({
        status: "up-to-date",
        currentVersion: options.appVersion,
        channel: options.channel,
        canAutoUpdate: false,
        message:
          options.channel === "dev"
            ? "Local dev build — no published release feed configured."
            : "No published desktop release found.",
        checkedAt,
      });
    }

    const cmp = compareVersion(options.appVersion, release.version);
    const available = cmp !== null && cmp < 0;
    return setState({
      status: available ? "available" : "up-to-date",
      currentVersion: options.appVersion,
      latestVersion: release.version,
      channel: options.channel,
      canAutoUpdate: false,
      releaseUrl: release.releaseUrl,
      ...(release.releaseNotes ? { releaseNotes: release.releaseNotes } : {}),
      message: available
        ? `Scuttle v${release.version} is available on GitHub Releases.`
        : `Running latest version (${options.appVersion}).`,
      checkedAt,
    });
  };

  const downloadUpdate = async (): Promise<DesktopUpdateState> => {
    const useNative = await resolveNativeFeed();
    if (!useNative || !options.nativeUpdater) {
      return setState({
        ...state,
        status: state.status === "available" ? "available" : "unsupported",
        canAutoUpdate: false,
        message:
          "Direct auto-download is available on release builds. Download from GitHub Releases.",
      });
    }
    setState({ ...state, status: "downloading", progress: 0, message: "Downloading update…" });
    try {
      await options.nativeUpdater.downloadUpdate();
      return setState({
        ...state,
        status: "ready",
        progress: 100,
        canAutoUpdate: true,
        message: "Update downloaded. Restart Scuttle to apply.",
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      return setState({
        ...state,
        status: "error",
        message: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      });
    }
  };

  const applyUpdate = async (): Promise<void> => {
    const useNative = await resolveNativeFeed();
    if (!useNative || !options.nativeUpdater) {
      throw new Error("Desktop auto-apply is only available when an update package is prepared.");
    }
    const nativeUpdater = options.nativeUpdater;
    const apply = () => nativeUpdater.applyUpdate();
    setState({ ...state, status: "applying", message: "Restarting to apply update…" });
    try {
      await (options.runApply === undefined ? apply() : options.runApply(apply));
    } catch (err) {
      setState({
        ...state,
        status: "ready",
        message: `Could not apply the update: ${err instanceof Error ? err.message : String(err)}`,
      });
      throw err;
    }
  };

  return {
    getState: () => state,
    checkForUpdate,
    downloadUpdate,
    applyUpdate,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      listeners.clear();
      try {
        options.nativeUpdater?.onStatusChange(null);
      } catch {
        // Ignore shutdown errors.
      }
    },
  };
};
