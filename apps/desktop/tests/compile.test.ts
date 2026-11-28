import { describe, expect, it, mock } from "bun:test";
import type { DesktopBridge, DesktopWindowState } from "@scuttle/contracts";
import {
  DESKTOP_CHANNEL_META,
  getExpectedBundleFolderName,
  parseDesktopCompileArgs,
} from "../../../scripts/desktop-compile-args.ts";
import { buildDesktopBridgePreload, resolveDesktopPlatform } from "../src/bun/bridgePreload.ts";
import type { WindowControlsHost } from "../src/bun/windowControls.ts";

interface FakePreloadWindow {
  __electrobunSendToHost?: (message: unknown) => void;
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

interface ListenerMap {
  [event: string]: Array<(...args: unknown[]) => void>;
}

const createFakeDesktopHost = (initial?: {
  maximized?: boolean;
  fullScreen?: boolean;
  frame?: { x: number; y: number; width: number; height: number };
}) => {
  const hostEventListeners: ListenerMap = {};
  const windowListeners: ListenerMap = {};
  const webviewListeners: ListenerMap = {};
  const executedScripts: string[] = [];

  let maximized = initial?.maximized ?? false;
  let fullScreen = initial?.fullScreen ?? false;
  let frame = initial?.frame ?? { x: 0, y: 0, width: 1920, height: 1080 };

  let isMaximizedCalls = 0;
  let getFrameCalls = 0;
  let getAllDisplaysCalls = 0;

  const display = {
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1032 },
  };

  const fakeWindow: WindowControlsHost = {
    ptr: null,
    webviewId: 42,
    isMaximized: () => {
      isMaximizedCalls += 1;
      return maximized;
    },
    isFullScreen: () => fullScreen,
    maximize: () => {
      maximized = true;
    },
    unmaximize: () => {
      maximized = false;
    },
    minimize: () => {},
    requestClose: () => {},
    getFrame: () => {
      getFrameCalls += 1;
      return frame;
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      windowListeners[event] ??= [];
      windowListeners[event].push(listener);
    },
    webview: {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        webviewListeners[event] ??= [];
        webviewListeners[event].push(listener);
      },
      executeJavascript: (code: string) => {
        executedScripts.push(code);
      },
    },
  };

  const emitWindow = (event: string) => {
    for (const listener of windowListeners[event] ?? []) {
      listener();
    }
  };

  const emitWebview = (event: string) => {
    for (const listener of webviewListeners[event] ?? []) {
      listener();
    }
  };

  const emitHostMessage = (detail: unknown) => {
    for (const listener of hostEventListeners[`host-message-${fakeWindow.webviewId}`] ?? []) {
      listener({ data: { detail } });
    }
  };

  const resetCounters = () => {
    executedScripts.length = 0;
    isMaximizedCalls = 0;
    getFrameCalls = 0;
    getAllDisplaysCalls = 0;
  };

  return {
    fakeWindow,
    executedScripts,
    emitWindow,
    emitWebview,
    emitHostMessage,
    resetCounters,
    setMaximized: (next: boolean) => {
      maximized = next;
    },
    setFullScreen: (next: boolean) => {
      fullScreen = next;
    },
    setFrame: (next: { x: number; y: number; width: number; height: number }) => {
      frame = next;
    },
    getCounts: () => ({
      executed: executedScripts.length,
      isMaximizedCalls,
      getFrameCalls,
      getAllDisplaysCalls,
    }),
    electrobunModule: {
      default: {
        events: {
          on: (event: string, listener: (...args: unknown[]) => void) => {
            hostEventListeners[event] ??= [];
            hostEventListeners[event].push(listener);
          },
        },
      },
      Screen: {
        getAllDisplays: () => {
          getAllDisplaysCalls += 1;
          return [display];
        },
        getPrimaryDisplay: () => display,
      },
      Utils: {
        openExternal: () => {},
      },
    },
  };
};

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("desktop compile CLI arguments", () => {
  it("defaults to fast dev compile and install with shortcut", () => {
    expect(parseDesktopCompileArgs([])).toEqual({
      env: "dev",
      installer: false,
      install: true,
      launch: false,
      shortcut: true,
      desktopShortcut: false,
      console: false,
      uninstall: false,
      purgeData: false,
      installDir: undefined,
      help: false,
    });
  });

  it("defaults --installer to canary channel when --env is omitted", () => {
    const parsed = parseDesktopCompileArgs([
      "--",
      "--installer",
      "--launch",
      "--desktop-shortcut",
      "--console",
    ]);
    expect(parsed.env).toBe("canary");
    expect(parsed.installer).toBe(true);
    expect(parsed.launch).toBe(true);
    expect(parsed.desktopShortcut).toBe(true);
    expect(parsed.console).toBe(true);
  });

  it("honors explicit --env, --no-install, --no-shortcut, and --install-dir", () => {
    const parsed = parseDesktopCompileArgs([
      "--env",
      "stable",
      "--no-install",
      "--no-shortcut",
      "--install-dir",
      "C:\\Apps\\Scuttle",
    ]);
    expect(parsed.env).toBe("stable");
    expect(parsed.installer).toBe(true);
    expect(parsed.install).toBe(false);
    expect(parsed.shortcut).toBe(false);
    expect(parsed.installDir).toBe("C:\\Apps\\Scuttle");
  });

  it("rejects invalid env and unknown flags", () => {
    expect(() => parseDesktopCompileArgs(["--env=nightly"])).toThrow(/Invalid --env/);
    expect(() => parseDesktopCompileArgs(["--bogus"])).toThrow(/Unknown option/);
  });

  it("computes platform bundle folder names matching Electrobun naming", () => {
    expect(getExpectedBundleFolderName("Scuttle Dev", "dev", "win")).toBe("ScuttleDev-dev");
    expect(getExpectedBundleFolderName("Scuttle Canary", "canary", "win")).toBe(
      "ScuttleCanary-canary",
    );
    expect(getExpectedBundleFolderName("Scuttle", "stable", "win")).toBe("Scuttle");
    expect(getExpectedBundleFolderName("Scuttle", "stable", "macos")).toBe("Scuttle.app");
    expect(DESKTOP_CHANNEL_META.dev.identifier).toBe("dev.scuttle.app.dev");
  });
});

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
});

describe("desktop window controls IPC deduping and coalescing", () => {
  it("coalesces resize bursts, skips move on non-win32, dedupes unchanged pushes, and forces sync on dom-ready/window.sync", async () => {
    const host = createFakeDesktopHost();
    mock.module("electrobun/bun", () => host.electrobunModule);
    const { attachWindowControls } = await import("../src/bun/windowControls.ts");

    const originalDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "linux", configurable: true });
    try {
      attachWindowControls(host.fakeWindow);

      host.emitWebview("dom-ready");
      expect(host.getCounts().executed).toBe(1);
      expect(host.getCounts().isMaximizedCalls).toBe(1);
      expect(host.getCounts().getFrameCalls).toBe(0);
      expect(host.getCounts().getAllDisplaysCalls).toBe(0);

      host.resetCounters();
      for (let i = 0; i < 60; i += 1) {
        host.emitWindow("move");
      }
      await sleepMs(30);
      expect(host.getCounts().executed).toBe(0);
      expect(host.getCounts().isMaximizedCalls).toBe(0);

      for (let i = 0; i < 60; i += 1) {
        host.emitWindow("resize");
      }
      await sleepMs(30);
      expect(host.getCounts().isMaximizedCalls).toBe(1);
      expect(host.getCounts().executed).toBe(0);

      host.resetCounters();
      host.setMaximized(true);
      for (let i = 0; i < 30; i += 1) {
        host.emitWindow("resize");
      }
      await sleepMs(30);
      expect(host.getCounts().isMaximizedCalls).toBe(1);
      expect(host.getCounts().executed).toBe(1);
      expect(host.executedScripts[0]).toContain('"maximized":true');

      host.resetCounters();
      host.emitWebview("dom-ready");
      host.emitHostMessage({ kind: "window.sync" });
      expect(host.getCounts().executed).toBe(2);

      host.resetCounters();
      host.emitHostMessage({ kind: "window.toggleMaximize" });
      expect(host.getCounts().executed).toBe(1);
      expect(host.executedScripts[0]).toContain('"maximized":false');
      await sleepMs(80);
      expect(host.getCounts().executed).toBe(1);

      host.resetCounters();
      host.setMaximized(true);
      host.emitWindow("resize");
      host.emitWindow("close");
      await sleepMs(30);
      expect(host.getCounts().executed).toBe(0);
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(process, "platform", originalDescriptor);
      }
    }
  });

  it("reads frame and displays only when maximized and not fullscreen on win32, and schedules move coalescing on win32", async () => {
    const host = createFakeDesktopHost({ maximized: false, fullScreen: false });
    mock.module("electrobun/bun", () => host.electrobunModule);
    const { attachWindowControls } = await import("../src/bun/windowControls.ts");

    const originalDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "linux", configurable: true });
    try {
      attachWindowControls(host.fakeWindow);

      Object.defineProperty(process, "platform", { value: "win32", configurable: true });
      host.emitWebview("dom-ready");
      expect(host.getCounts().executed).toBe(1);
      expect(host.getCounts().isMaximizedCalls).toBe(1);
      expect(host.getCounts().getFrameCalls).toBe(0);
      expect(host.getCounts().getAllDisplaysCalls).toBe(0);

      host.resetCounters();
      host.setMaximized(true);
      for (let i = 0; i < 20; i += 1) {
        host.emitWindow("move");
      }
      await sleepMs(30);
      expect(host.getCounts().executed).toBe(1);
      expect(host.getCounts().isMaximizedCalls).toBe(1);
      expect(host.getCounts().getFrameCalls).toBe(1);
      expect(host.getCounts().getAllDisplaysCalls).toBe(1);
      expect(host.executedScripts[0]).toContain('"bottom":48');

      host.resetCounters();
      host.emitWindow("move");
      await sleepMs(30);
      expect(host.getCounts().executed).toBe(0);

      host.resetCounters();
      host.setFullScreen(true);
      host.emitWindow("resize");
      await sleepMs(30);
      expect(host.getCounts().executed).toBe(1);
      expect(host.getCounts().getFrameCalls).toBe(0);
      expect(host.getCounts().getAllDisplaysCalls).toBe(0);
      expect(host.executedScripts[0]).toContain('"bottom":0');

      host.emitWindow("close");
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(process, "platform", originalDescriptor);
      }
    }
  });
});
