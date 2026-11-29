import { describe, expect, it } from "bun:test";
import type { DesktopBridge, DesktopUpdateState } from "@scuttle/contracts";
import type { UpdateStatusEntry } from "electrobun/bun";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";
import { createDesktopUpdater, type NativeElectrobunUpdater } from "../src/bun/desktopUpdater.ts";

describe("createDesktopUpdater", () => {
  it("uses native Electrobun Updater when baseUrl is configured", async () => {
    let listener: ((entry: UpdateStatusEntry) => void) | null = null;
    let applied = false;
    let beforeApplyCalled = false;

    const nativeUpdater: NativeElectrobunUpdater = {
      getLocalInfo: async () => ({
        version: "0.1.0",
        hash: "abc",
        baseUrl: "https://releases.scuttle.dev/stable",
        channel: "stable",
        name: "Scuttle",
        identifier: "dev.scuttle.app",
      }),
      checkForUpdate: async () => ({
        version: "0.2.0",
        hash: "def",
        updateAvailable: true,
        updateReady: false,
        error: "",
      }),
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
    };

    const states: DesktopUpdateState[] = [];
    const updater = createDesktopUpdater({
      appVersion: "0.1.0",
      channel: "stable",
      nativeUpdater,
      beforeApply: async () => {
        beforeApplyCalled = true;
      },
    });
    const unsub = updater.subscribe((s) => states.push(s));

    const checked = await updater.checkForUpdate();
    expect(checked.status).toBe("available");
    expect(checked.latestVersion).toBe("0.2.0");
    expect(checked.canAutoUpdate).toBe(true);

    const downloaded = await updater.downloadUpdate();
    expect(downloaded.status).toBe("ready");
    expect(downloaded.progress).toBe(100);
    expect(states.some((s) => s.status === "downloading" && s.progress === 64)).toBe(true);

    await updater.applyUpdate();
    expect(beforeApplyCalled).toBe(true);
    expect(applied).toBe(true);

    unsub();
    updater.dispose();
  });

  it("falls back to GitHub Releases when native baseUrl is empty", async () => {
    const updater = createDesktopUpdater({
      appVersion: "0.1.0-dev",
      channel: "dev",
      nativeUpdater: {
        getLocalInfo: async () => ({
          version: "0.1.0",
          hash: "dev",
          baseUrl: "",
          channel: "dev",
          name: "Scuttle Dev",
          identifier: "dev.scuttle.app.dev",
        }),
        checkForUpdate: async () => {
          throw new Error("should not call native check");
        },
        downloadUpdate: async () => {},
        applyUpdate: async () => {},
        onStatusChange: () => {},
      },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            tag_name: "v0.3.0",
            html_url: "https://github.com/aidan-neel/scuttle/releases/tag/v0.3.0",
            body: "Desktop release",
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });

    const checked = await updater.checkForUpdate();
    expect(checked.status).toBe("available");
    expect(checked.latestVersion).toBe("0.3.0");
    expect(checked.canAutoUpdate).toBe(false);
    expect(checked.releaseUrl).toBe("https://github.com/aidan-neel/scuttle/releases/tag/v0.3.0");
    updater.dispose();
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
