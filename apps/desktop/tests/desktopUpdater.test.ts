import { describe, expect, it } from "bun:test";
import type { DesktopBridge, DesktopUpdateState } from "@scuttle/contracts";
import type { UpdateStatusEntry } from "electrobun/bun";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";
import { createDesktopUpdater, type NativeElectrobunUpdater } from "../src/bun/desktopUpdater.ts";
import type { DirectCheck, DirectUpdater } from "../src/bun/directUpdater.ts";

const LOCAL_INFO = {
  version: "0.1.0",
  hash: "abc",
  baseUrl: "https://github.com/aidan-neel/scuttle/releases/latest/download",
  channel: "stable",
  name: "Scuttle",
  identifier: "dev.scuttle.app",
};

const AVAILABLE: DirectCheck = {
  version: "0.2.0",
  releaseUrl: "https://github.com/aidan-neel/scuttle/releases/tag/v0.2.0",
  available: true,
  switchesTrack: false,
  canAutoUpdate: true,
  blocker: null,
};

const TRACK = { track: "stable", saveTrack: () => {} } as const;

const fakeDirect = (
  overrides: Partial<DirectUpdater> & { readonly result?: DirectCheck | null } = {},
): DirectUpdater & { readonly calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    check:
      overrides.check ??
      (async (version, track) => {
        calls.push(`check:${version}:${track}`);
        return overrides.result === undefined ? AVAILABLE : overrides.result;
      }),
    download:
      overrides.download ??
      (async (onProgress) => {
        calls.push("download");
        onProgress(37);
      }),
    apply:
      overrides.apply ??
      (async () => {
        calls.push("apply");
      }),
  };
};

const fakeNative = (overrides: Partial<NativeElectrobunUpdater> = {}): NativeElectrobunUpdater => ({
  getLocalInfo: async () => LOCAL_INFO,
  checkForUpdate: async () => ({
    version: "0.2.0",
    hash: "def",
    updateAvailable: true,
    updateReady: false,
    error: "",
  }),
  downloadUpdate: async () => {},
  applyUpdate: async () => {},
  onStatusChange: () => {},
  ...overrides,
});

describe("createDesktopUpdater", () => {
  it("downloads and applies through the native updater when its feed works", async () => {
    let listener: ((entry: UpdateStatusEntry) => void) | null = null;
    let applied = false;
    let ranApply = false;
    const direct = fakeDirect();
    const nativeUpdater = fakeNative({
      downloadUpdate: async () => {
        listener?.({
          status: "download-progress",
          message: "Downloading",
          timestamp: Date.now(),
          details: { progress: 64 },
        });
      },
      applyUpdate: async () => {
        applied = true;
      },
      onStatusChange: (cb) => {
        listener = cb;
      },
    });
    const states: DesktopUpdateState[] = [];
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct,
      nativeUpdater,
      runApply: async (apply) => {
        ranApply = true;
        await apply();
      },
    });
    updater.subscribe((s) => states.push(s));

    const checked = await updater.checkForUpdate();
    expect(checked).toMatchObject({
      status: "available",
      latestVersion: "0.2.0",
      canAutoUpdate: true,
    });

    const downloaded = await updater.downloadUpdate();
    expect(downloaded).toMatchObject({ status: "ready", progress: 100 });
    expect(states.some((s) => s.status === "downloading" && s.progress === 64)).toBe(true);

    await updater.applyUpdate();
    expect(ranApply).toBe(true);
    expect(applied).toBe(true);
    expect(direct.calls).toEqual([]);
    updater.dispose();
  });

  it("keeps idle state when the native core fails to configure at startup", async () => {
    let attached = false;
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct: fakeDirect(),
      nativeUpdater: fakeNative({
        getLocalInfo: async () => {
          throw new Error("The native core updater is unavailable or could not be configured");
        },
        onStatusChange: (cb) => {
          attached = true;
          cb?.({
            status: "error",
            message: "The native core updater is unavailable or could not be configured",
            timestamp: Date.now(),
          });
        },
      }),
    });

    expect(updater.getState().status).toBe("idle");
    expect(attached).toBe(false);

    const checked = await updater.checkForUpdate();
    expect(checked).toMatchObject({ status: "available", canAutoUpdate: true });
    expect(attached).toBe(false);
    updater.dispose();
  });

  it("falls back to the direct updater when the native check reports an error", async () => {
    const direct = fakeDirect();
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct,
      nativeUpdater: fakeNative({
        checkForUpdate: async () => ({
          version: "",
          hash: "",
          updateAvailable: false,
          updateReady: false,
          error: "feed unreachable",
        }),
      }),
    });

    const checked = await updater.checkForUpdate();
    expect(checked).toMatchObject({
      status: "available",
      canAutoUpdate: true,
      latestVersion: "0.2.0",
    });

    const downloaded = await updater.downloadUpdate();
    expect(downloaded.status).toBe("ready");
    expect(direct.calls).toEqual(["check:0.1.0:stable", "download"]);
  });

  it("finishes the download with the direct updater when the native download fails", async () => {
    const direct = fakeDirect();
    const states: DesktopUpdateState[] = [];
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct,
      nativeUpdater: fakeNative({
        downloadUpdate: async () => {
          throw new Error("native download failed");
        },
      }),
    });
    updater.subscribe((s) => states.push(s));

    await updater.checkForUpdate();
    const downloaded = await updater.downloadUpdate();
    expect(downloaded).toMatchObject({ status: "ready", progress: 100 });
    expect(states.some((s) => s.status === "downloading" && s.progress === 37)).toBe(true);

    await updater.applyUpdate();
    expect(direct.calls).toEqual(["check:0.1.0:stable", "download", "apply"]);
  });

  it("stays idle when a background check is offline but reports an explicit check failure", async () => {
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct: fakeDirect({ result: null }),
    });

    expect((await updater.checkForUpdate({ background: true })).status).toBe("idle");
    expect((await updater.checkForUpdate()).status).toBe("error");
  });

  it("explains in the app when the install cannot replace itself", async () => {
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct: fakeDirect({
        result: {
          ...AVAILABLE,
          canAutoUpdate: false,
          blocker: "Move Scuttle to Applications to enable one-click updates.",
        },
      }),
    });

    const checked = await updater.checkForUpdate();
    expect(checked).toMatchObject({
      status: "available",
      canAutoUpdate: false,
      releaseUrl: AVAILABLE.releaseUrl,
    });
    expect(checked.message).toContain("Move Scuttle to Applications");
  });

  it("returns to ready with the error when restarting into the update fails", async () => {
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct: fakeDirect({
        apply: async () => {
          throw new Error("helper did not start");
        },
      }),
    });

    await updater.checkForUpdate();
    await updater.downloadUpdate();
    await expect(updater.applyUpdate()).rejects.toThrow("helper did not start");
    expect(updater.getState()).toMatchObject({ status: "ready" });
    expect(updater.getState().message).toContain("helper did not start");
  });

  it("runs a background check after the initial delay", async () => {
    const direct = fakeDirect();
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      ...TRACK,
      direct,
    });

    updater.startBackgroundChecks({ initialDelayMs: 1, intervalMs: 60_000 });
    await Bun.sleep(20);
    expect(updater.getState().status).toBe("available");
    updater.dispose();
  });

  it("saves a new release track and re-checks on it without the stable-only native feed", async () => {
    const saved: string[] = [];
    const direct = fakeDirect({
      result: { ...AVAILABLE, version: "0.6.0-beta.1" },
    });
    let nativeChecks = 0;
    const updater = createDesktopUpdater({
      appVersion: "0.5.1",
      channel: "stable",
      track: "stable",
      saveTrack: (track) => saved.push(track),
      direct,
      nativeUpdater: fakeNative({
        checkForUpdate: async () => {
          nativeChecks += 1;
          return {
            version: "0.5.1",
            hash: "x",
            updateAvailable: false,
            updateReady: false,
            error: "",
          };
        },
      }),
    });

    expect(await updater.checkForUpdate()).toMatchObject({ status: "up-to-date", track: "stable" });
    expect(nativeChecks).toBe(1);

    const switched = await updater.setTrack("prerelease");
    expect(saved).toEqual(["prerelease"]);
    expect(switched).toMatchObject({
      status: "available",
      track: "prerelease",
      latestVersion: "0.6.0-beta.1",
      canAutoUpdate: true,
    });
    expect(nativeChecks).toBe(1);
    expect(direct.calls).toEqual(["check:0.5.1:prerelease"]);

    await updater.downloadUpdate();
    expect(direct.calls).toEqual(["check:0.5.1:prerelease", "download"]);
  });

  it("offers a one-click switch back to the stable release", async () => {
    const updater = createDesktopUpdater({
      appVersion: "0.6.0-beta.1",
      channel: "canary",
      track: "stable",
      saveTrack: () => {},
      direct: fakeDirect({ result: { ...AVAILABLE, version: "0.5.1", switchesTrack: true } }),
    });

    const checked = await updater.checkForUpdate();
    expect(checked).toMatchObject({
      status: "available",
      latestVersion: "0.5.1",
      canAutoUpdate: true,
      switchesTrack: true,
    });
    expect(checked.message).toBe("Scuttle v0.5.1 is the latest stable release.");
  });

  it("refuses to switch tracks while an update downloads", async () => {
    let finish = () => {};
    const saved: string[] = [];
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      track: "stable",
      saveTrack: (track) => saved.push(track),
      direct: fakeDirect({
        download: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      }),
    });

    await updater.checkForUpdate();
    const downloading = updater.downloadUpdate();
    await expect(updater.setTrack("prerelease")).rejects.toThrow("Wait for the current update");
    expect(saved).toEqual([]);
    expect(updater.getState().track).toBe("stable");
    finish();
    await downloading;
  });

  it("gives the bridge a long timeout for downloads and applies", () => {
    const script = buildDesktopBridgePreload({
      platform: "darwin",
      appVersion: "0.1.0",
      serverUrl: "http://127.0.0.1:4312",
      channel: "stable",
    });
    expect(script).toContain('"updater.download": 600000');
    expect(script).toContain('"updater.apply": 120000');
  });

  it("exposes updater methods through DesktopBridge preload", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const win: {
      __electrobunSendToHost?: (message: unknown) => void;
      __scuttleDesktopEmit?: (event: unknown) => void;
      scuttleDesktop?: DesktopBridge;
    } = {
      __electrobunSendToHost: (message) => {
        sent.push(message as Record<string, unknown>);
      },
    };
    const script = buildDesktopBridgePreload({
      platform: "linux",
      appVersion: "0.1.0",
      serverUrl: "http://127.0.0.1:4312",
      channel: "stable",
    });
    new Function("window", script)(win);

    const observed: DesktopUpdateState[] = [];
    const unsub = win.scuttleDesktop!.onUpdateStateChange!((next) => observed.push(next));
    expect(sent.some((m) => m["kind"] === "updater.sync")).toBe(true);

    const checkPromise = win.scuttleDesktop!.checkForDesktopUpdate!();
    const checkMsg = sent.find((m) => m["kind"] === "updater.check");
    expect(checkMsg).toBeDefined();

    win.__scuttleDesktopEmit!({
      kind: "updater-reply",
      requestId: checkMsg!["requestId"],
      state: {
        status: "available",
        currentVersion: "0.1.0",
        latestVersion: "0.2.0",
        channel: "stable",
        canAutoUpdate: true,
      },
    });

    const result = await checkPromise;
    expect(result.status).toBe("available");
    expect(result.latestVersion).toBe("0.2.0");

    const trackPromise = win.scuttleDesktop!.setUpdateTrack!("prerelease");
    const trackMsg = sent.find((m) => m["kind"] === "updater.setTrack");
    expect(trackMsg).toMatchObject({ track: "prerelease" });
    win.__scuttleDesktopEmit!({
      kind: "updater-reply",
      requestId: trackMsg!["requestId"],
      state: {
        status: "up-to-date",
        currentVersion: "0.1.0",
        channel: "stable",
        track: "prerelease",
        canAutoUpdate: true,
      },
    });
    expect((await trackPromise).track).toBe("prerelease");

    win.__scuttleDesktopEmit!({
      kind: "update-state",
      state: {
        status: "downloading",
        currentVersion: "0.1.0",
        latestVersion: "0.2.0",
        channel: "stable",
        canAutoUpdate: true,
        progress: 42,
      },
    });
    expect(observed.at(-1)?.progress).toBe(42);
    unsub();
  });
});
