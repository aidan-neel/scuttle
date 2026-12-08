import { describe, expect, it, mock } from "bun:test";
import { type DesktopRuntimeState, MAC_TRAFFIC_LIGHTS } from "@scuttle/contracts";
import type { DesktopFileSaver } from "../src/bun/fileSave.ts";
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

const { attachWindowControls, computeMaximizedWorkAreaInsets, DESKTOP_WINDOW_CHROME } =
  await import("../src/bun/windowControls.ts");

describe("DESKTOP_WINDOW_CHROME", () => {
  const APPKIT_CLOSE_FRAME = { x: 7, y: 6, width: 14, height: 16 };
  const closeCenter = () => ({
    x:
      APPKIT_CLOSE_FRAME.x +
      DESKTOP_WINDOW_CHROME.trafficLightOffset.x +
      APPKIT_CLOSE_FRAME.width / 2,
    y:
      APPKIT_CLOSE_FRAME.y +
      DESKTOP_WINDOW_CHROME.trafficLightOffset.y +
      APPKIT_CLOSE_FRAME.height / 2,
  });

  it("centers the traffic lights on the 31px centerline the web headers share", () => {
    expect(MAC_TRAFFIC_LIGHTS.centerY).toBe(8 + 1 + 44 / 2);
    expect(closeCenter()).toEqual({ x: MAC_TRAFFIC_LIGHTS.centerX, y: MAC_TRAFFIC_LIGHTS.centerY });
    expect(DESKTOP_WINDOW_CHROME.trafficLightOffset).toEqual({ x: 14, y: 17 });
  });

  it("keeps the zoom button inside the strip the web UI reserves for the traffic lights", () => {
    const zoomRightEdge = closeCenter().x + 2 * 20 + 12 / 2;

    expect(zoomRightEdge).toBeLessThan(MAC_TRAFFIC_LIGHTS.reservedWidth);
  });
});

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

describe("attachWindowControls file.save IPC", () => {
  const attachHost = (webviewId: number, fileSaver?: DesktopFileSaver) => {
    delete hostEventListeners[`host-message-${webviewId}`];
    const executedScripts: string[] = [];
    attachWindowControls(
      {
        ptr: null,
        webviewId,
        isMaximized: () => false,
        isFullScreen: () => false,
        maximize: () => {},
        unmaximize: () => {},
        minimize: () => {},
        requestClose: () => {},
        getFrame: () => ({ x: 0, y: 0, width: 1280, height: 820 }),
        on: () => {},
        webview: { on: () => {}, executeJavascript: (code) => executedScripts.push(code) },
      },
      fileSaver === undefined ? {} : { fileSaver },
    );

    const send = async (detail: unknown) => {
      for (const listener of hostEventListeners[`host-message-${webviewId}`] ?? []) {
        listener({ data: { detail } });
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    };

    return { executedScripts, send };
  };

  it("saves through the file saver and replies with the saved path", async () => {
    const requests: unknown[] = [];
    const { executedScripts, send } = attachHost(81, {
      save: async (input) => {
        requests.push(input);
        return { path: "/Users/me/Downloads/shot.png", fileName: "shot.png" };
      },
    });

    await send({
      kind: "file.save",
      requestId: "save-1",
      fileName: "shot.png",
      base64: "iVBORw==",
    });

    expect(requests).toEqual([
      { kind: "file.save", requestId: "save-1", fileName: "shot.png", base64: "iVBORw==" },
    ]);
    expect(executedScripts).toEqual([
      'window.__scuttleDesktopEmit?.({"kind":"file-save-reply","requestId":"save-1","saved":{"path":"/Users/me/Downloads/shot.png","fileName":"shot.png"}});',
    ]);
  });

  it("replies with the error when saving fails", async () => {
    const { executedScripts, send } = attachHost(82, {
      save: async () => {
        throw new Error("Disk full.");
      },
    });

    await send({ kind: "file.save", requestId: "save-2", fileName: "a.png", base64: "" });

    expect(executedScripts).toEqual([
      'window.__scuttleDesktopEmit?.({"kind":"file-save-reply","requestId":"save-2","error":"Disk full."});',
    ]);
  });

  it("answers a malformed request with an error instead of dropping it", async () => {
    const requests: unknown[] = [];
    const { executedScripts, send } = attachHost(83, {
      save: async (input) => {
        requests.push(input);
        return { path: "", fileName: "" };
      },
    });

    await send({ kind: "file.save", requestId: "save-3", fileName: "a.png", base64: 42 });
    await send({ kind: "file.save", fileName: "a.png", base64: "" });

    expect(requests).toEqual([]);
    expect(executedScripts).toHaveLength(1);
    expect(executedScripts[0]).toContain('"kind":"file-save-reply","requestId":"save-3","error":');
  });
});
