import { describe, expect, it, mock } from "bun:test";
import type { DesktopRuntimeState } from "@scuttle/contracts";
import type { WindowControlsHost } from "../src/bun/windowControls.ts";

const DISPLAY = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
};

const hostEventListeners: Record<string, Array<(event: unknown) => void>> = {};

mock.module("electrobun/bun", () => ({
  default: {
    events: {
      on: (event: string, listener: (event: unknown) => void) => {
        hostEventListeners[event] ??= [];
        hostEventListeners[event].push(listener);
      },
    },
  },
  Screen: {
    getAllDisplays: () => [DISPLAY],
    getPrimaryDisplay: () => DISPLAY,
  },
  Utils: { openExternal: () => {} },
}));

const { attachWindowControls, computeMaximizedWorkAreaInsets } =
  await import("../src/bun/windowControls.ts");

describe("computeMaximizedWorkAreaInsets", () => {
  it("returns zero insets on non-win32, when not maximized, or in fullscreen", () => {
    const fullBoundsFrame = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(
      computeMaximizedWorkAreaInsets({
        platform: "linux",
        maximized: true,
        fullScreen: false,
        frame: fullBoundsFrame,
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: false,
        fullScreen: false,
        frame: fullBoundsFrame,
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: true,
        frame: fullBoundsFrame,
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("returns zero insets for a normal maximized window matching workArea or with OS border overhang", () => {
    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: 0, y: 0, width: 1920, height: 1032 },
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: -8, y: -8, width: 1936, height: 1048 },
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: 0, y: 0, width: 1920, height: 1048 },
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("returns exact clamped overlap when a maximized frame genuinely extends behind the taskbar", () => {
    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: 0, y: 0, width: 1920, height: 1080 },
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 48, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: -8, y: -8, width: 1936, height: 1096 },
        display: DISPLAY,
      }),
    ).toEqual({ top: 0, right: 0, bottom: 48, left: 0 });

    expect(
      computeMaximizedWorkAreaInsets({
        platform: "win32",
        maximized: true,
        fullScreen: false,
        frame: { x: 0, y: 0, width: 1920, height: 1080 },
        display: {
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 64, y: 40, width: 1856, height: 1040 },
        },
      }),
    ).toEqual({ top: 40, right: 0, bottom: 0, left: 64 });
  });
});

describe("attachWindowControls runtime IPC", () => {
  it("forwards runtime.sync and runtime.set commands to the runtime controller", async () => {
    delete hostEventListeners["host-message-77"];
    const webviewListeners: Record<string, Array<() => void>> = {};
    const executedScripts: string[] = [];

    let currentState: DesktopRuntimeState = {
      mode: "local",
      activeMode: "local",
      preferredWslDistro: "Ubuntu-24.04",
      activeWslDistro: null,
      availableDistros: [{ name: "Ubuntu-24.04", isDefault: true, state: "Running", version: 2 }],
      wslAvailable: true,
      switching: false,
      error: null,
    };

    const hostWindow: WindowControlsHost = {
      ptr: null,
      webviewId: 77,
      isMaximized: () => false,
      isFullScreen: () => false,
      maximize: () => {},
      unmaximize: () => {},
      minimize: () => {},
      requestClose: () => {},
      getFrame: () => ({ x: 0, y: 0, width: 1280, height: 820 }),
      on: () => {},
      webview: {
        on: (event, listener) => {
          webviewListeners[event] ??= [];
          webviewListeners[event].push(listener);
        },
        executeJavascript: (code) => {
          executedScripts.push(code);
        },
      },
    };

    attachWindowControls(hostWindow, {
      runtime: {
        getState: () => currentState,
        subscribe: () => () => {},
        setPreference: async (input) => {
          currentState = {
            ...currentState,
            mode: input.mode,
            activeMode: input.mode,
            preferredWslDistro: input.wslDistro ?? null,
            activeWslDistro: input.mode === "wsl" ? (input.wslDistro ?? null) : null,
          };
          return currentState;
        },
      },
    });

    for (const listener of webviewListeners["dom-ready"] ?? []) {
      listener();
    }
    expect(executedScripts.some((s) => s.includes('"kind":"runtime-state"'))).toBe(true);

    executedScripts.length = 0;
    for (const listener of hostEventListeners["host-message-77"] ?? []) {
      listener({
        data: {
          detail: {
            kind: "runtime.set",
            requestId: "rt-1",
            mode: "wsl",
            wslDistro: "Ubuntu-24.04",
          },
        },
      });
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(
      executedScripts.some(
        (s) =>
          s.includes('"kind":"runtime-reply"') &&
          s.includes('"requestId":"rt-1"') &&
          s.includes('"activeMode":"wsl"'),
      ),
    ).toBe(true);
  });
});
