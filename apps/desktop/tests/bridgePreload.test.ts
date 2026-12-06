import { describe, expect, it } from "bun:test";
import type { DesktopBridge, DesktopWindowState } from "@scuttle/contracts";
import { buildDesktopBridgePreload, resolveDesktopPlatform } from "../src/bun/bridgePreload.ts";

interface FakePreloadWindow {
  __electrobunSendToHost?: (message: unknown) => void;
  __electrobunInternalBridge?: { postMessage: (message: string) => void };
  __electrobunWindowId?: number;
  __scuttleDesktopEmit?: (event: unknown) => void;
  scuttleDesktop?: DesktopBridge;
  open?: (...args: unknown[]) => void;
}

const evalPreload = (
  options: Parameters<typeof buildDesktopBridgePreload>[0],
): {
  readonly win: FakePreloadWindow;
  readonly sentMessages: unknown[];
} => {
  const sentMessages: unknown[] = [];
  const win: FakePreloadWindow = {
    __electrobunSendToHost: (message: unknown) => {
      sentMessages.push(message);
    },
  };
  const script = buildDesktopBridgePreload(options);
  new Function("window", script)(win);
  return { win, sentMessages };
};

const MAC = { platform: "darwin", appVersion: "0.1.0-dev", serverUrl: "" } as const;

describe("desktop bridge preload", () => {
  it("normalizes platform and serializes bridge info", () => {
    expect(resolveDesktopPlatform("win32")).toBe("win32");
    expect(resolveDesktopPlatform("darwin")).toBe("darwin");
    expect(resolveDesktopPlatform("linux")).toBe("linux");
    expect(resolveDesktopPlatform("freebsd")).toBe("linux");

    const script = buildDesktopBridgePreload({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
    });
    expect(script).toContain('"platform":"win32"');
    expect(script).toContain('"serverUrl":"http://127.0.0.1:4312"');
  });

  it("exposes frozen info synchronously and dedupes window.sync and state notifications", async () => {
    const { win, sentMessages } = evalPreload({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
    });
    const bridge = win.scuttleDesktop;
    if (!bridge || !win.__scuttleDesktopEmit) {
      throw new Error("Expected preload bridge to initialize");
    }

    expect(bridge.info).toEqual({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
    });
    expect(Object.isFrozen(bridge.info)).toBe(true);
    expect(await bridge.getDesktopInfo()).toEqual({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
    });

    const received: DesktopWindowState[] = [];
    const unsubscribe = bridge.onWindowStateChange?.((state) => {
      received.push(state);
    });
    expect(sentMessages).toEqual([{ kind: "window.sync" }]);

    const initialRef = await bridge.getWindowState?.();
    expect(sentMessages).toEqual([{ kind: "window.sync" }, { kind: "window.sync" }]);
    expect(initialRef).toEqual({
      maximized: false,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: false,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(received).toEqual([
      { maximized: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
    ]);
    const syncedRef = await bridge.getWindowState?.();
    expect(sentMessages).toHaveLength(2);

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: false,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(received).toHaveLength(1);
    expect(await bridge.getWindowState?.()).toBe(syncedRef);

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: true,
      insets: { top: 0, right: 0, bottom: 48, left: 0 },
    });
    expect(received).toEqual([
      { maximized: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
      { maximized: true, insets: { top: 0, right: 0, bottom: 48, left: 0 } },
    ]);
    const maximizedRef = await bridge.getWindowState?.();
    expect(maximizedRef).not.toBe(syncedRef);

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: true,
      insets: { top: 0, right: 0, bottom: 48, left: 0 },
    });
    expect(received).toHaveLength(2);
    expect(await bridge.getWindowState?.()).toBe(maximizedRef);

    const lateReceived: DesktopWindowState[] = [];
    const unsubscribeLate = bridge.onWindowStateChange?.((state) => {
      lateReceived.push(state);
    });
    expect(sentMessages).toHaveLength(2);
    expect(lateReceived).toEqual([
      { maximized: true, insets: { top: 0, right: 0, bottom: 48, left: 0 } },
    ]);

    unsubscribe?.();
    unsubscribeLate?.();
  });

  it("delivers the first host window-state notification even when initialMaximized is true", async () => {
    const { win } = evalPreload({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
      initialMaximized: true,
    });
    const bridge = win.scuttleDesktop;
    if (!bridge || !win.__scuttleDesktopEmit) {
      throw new Error("Expected preload bridge to initialize");
    }

    const received: DesktopWindowState[] = [];
    const unsubscribe = bridge.onWindowStateChange?.((state) => {
      received.push(state);
    });

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: true,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(received).toEqual([
      { maximized: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
    ]);

    win.__scuttleDesktopEmit({
      kind: "window-state",
      maximized: true,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(received).toHaveLength(1);
    expect(await bridge.getWindowState?.()).toEqual({
      maximized: true,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    unsubscribe?.();
  });

  it("ends a native window move through Electrobun's internal bridge for this window", async () => {
    const posted: string[] = [];
    const win: FakePreloadWindow = {
      __electrobunInternalBridge: { postMessage: (message) => posted.push(message) },
      __electrobunWindowId: 7,
    };
    new Function("window", buildDesktopBridgePreload(MAC))(win);

    await win.scuttleDesktop?.endWindowMove?.();

    expect(
      posted.map((batch) => (JSON.parse(batch) as string[]).map((m) => JSON.parse(m))),
    ).toEqual([[{ type: "message", id: "stopWindowMove", payload: { id: 7 } }]]);
  });

  it("does nothing on endWindowMove when Electrobun's internal bridge is missing", async () => {
    const win: FakePreloadWindow = {};
    new Function("window", buildDesktopBridgePreload(MAC))(win);

    await expect(win.scuttleDesktop?.endWindowMove?.()).resolves.toBeUndefined();
  });

  it("delivers navigate events to subscribers until they unsubscribe", () => {
    const { win } = evalPreload({ platform: "darwin", appVersion: "0.1.0-dev", serverUrl: "" });
    const bridge = win.scuttleDesktop;
    const emit = win.__scuttleDesktopEmit;
    if (!bridge?.onNavigate || !emit) {
      throw new Error("Expected preload bridge to expose onNavigate");
    }

    const hrefs: string[] = [];
    const unsubscribe = bridge.onNavigate((href) => hrefs.push(href));
    emit({ kind: "navigate", href: "/settings/general" });
    emit({ kind: "navigate", href: 42 });
    unsubscribe();
    emit({ kind: "navigate", href: "/issues" });

    expect(hrefs).toEqual(["/settings/general"]);
  });

  it("tells before-quit subscribers the app is quitting until they unsubscribe", () => {
    const { win } = evalPreload({ platform: "darwin", appVersion: "0.1.0-dev", serverUrl: "" });
    const bridge = win.scuttleDesktop;
    const emit = win.__scuttleDesktopEmit;
    if (!bridge?.onBeforeQuit || !emit) {
      throw new Error("Expected preload bridge to expose onBeforeQuit");
    }

    let quits = 0;
    const unsubscribe = bridge.onBeforeQuit(() => {
      quits += 1;
    });
    emit({ kind: "before-quit" });
    unsubscribe();
    emit({ kind: "before-quit" });

    expect(quits).toBe(1);
  });
});

describe("desktop bridge saveFile", () => {
  const OPTIONS = { platform: "darwin", appVersion: "0.1.0-dev", serverUrl: "" } as const;

  const loadBridge = () => {
    const { win, sentMessages } = evalPreload(OPTIONS);
    const bridge = win.scuttleDesktop;
    const emit = win.__scuttleDesktopEmit;
    if (!bridge?.saveFile || !emit) throw new Error("Expected the bridge to expose saveFile");

    return { saveFile: bridge.saveFile, emit, sentMessages };
  };

  it("posts a file.save request and resolves with the saved file", async () => {
    const { saveFile, emit, sentMessages } = loadBridge();
    const pending = saveFile({ fileName: "shot.png", base64: "iVBORw==" });

    expect(sentMessages).toEqual([
      { kind: "file.save", requestId: "save-1", fileName: "shot.png", base64: "iVBORw==" },
    ]);

    emit({
      kind: "file-save-reply",
      requestId: "save-1",
      saved: { path: "/Users/me/Downloads/shot.png", fileName: "shot.png" },
    });

    expect(await pending).toEqual({ path: "/Users/me/Downloads/shot.png", fileName: "shot.png" });
  });

  it("rejects with the host's error message", async () => {
    const { saveFile, emit } = loadBridge();
    const pending = saveFile({ fileName: "shot.png", base64: "" });

    emit({ kind: "file-save-reply", requestId: "save-1", error: "Disk full." });

    await expect(pending).rejects.toThrow("Disk full.");
  });

  it("rejects when the host replies without a saved file", async () => {
    const { saveFile, emit } = loadBridge();
    const pending = saveFile({ fileName: "shot.png", base64: "" });

    emit({ kind: "file-save-reply", requestId: "save-1" });

    await expect(pending).rejects.toThrow("could not save the file");
  });

  it("rejects instead of resolving when there is no host to post to", async () => {
    const win: FakePreloadWindow = {};
    new Function("window", buildDesktopBridgePreload(OPTIONS))(win);

    await expect(win.scuttleDesktop?.saveFile?.({ fileName: "a.png", base64: "" })).rejects.toThrow(
      "bridge is not available",
    );
  });
});
