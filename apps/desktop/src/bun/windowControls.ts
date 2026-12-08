import {
  type DesktopBackendMode,
  type DesktopRuntimeState,
  MAC_TRAFFIC_LIGHTS,
} from "@scuttle/contracts";
import type { Pointer } from "bun:ffi";
import Electrobun, { type Display, Screen, Utils } from "electrobun/bun";
import type { DesktopUpdaterController } from "./desktopUpdater.ts";
import type { DesktopFileSaver } from "./fileSave.ts";
import type { GlobalVoiceHotkeyController } from "./globalVoiceHotkey.ts";
import { type HostCommand, parseHostCommand, type RendererErrorReport } from "./hostCommand.ts";
import type { VoiceHudController } from "./voiceHud.ts";
import { applyDesktopWindowIcon } from "./windowIcon.ts";

interface WindowControlsWebview {
  readonly on: (event: "dom-ready", listener: () => void) => void;
  readonly executeJavascript: (code: string) => void;
}

export interface WindowControlsHost {
  readonly ptr: Pointer | null;
  readonly webviewId: number;
  readonly webview?: WindowControlsWebview | undefined;
  readonly isMaximized: () => boolean;
  readonly isFullScreen: () => boolean;
  readonly maximize: () => void;
  readonly unmaximize: () => void;
  readonly minimize: () => void;
  readonly requestClose: () => void;
  readonly getFrame: () => {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly on: (
    event: "resize" | "move" | "close" | "focus" | "blur",
    listener: () => void,
  ) => void;
}

interface DesktopRuntimeBridgeController {
  readonly getState: () => DesktopRuntimeState;
  readonly subscribe: (listener: (state: DesktopRuntimeState) => void) => () => void;
  readonly setPreference: (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => Promise<DesktopRuntimeState>;
}

interface WindowInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface WindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface MaximizedWorkAreaInsetsInput {
  readonly platform: string;
  readonly maximized: boolean;
  readonly fullScreen: boolean;
  readonly frame: WindowRect;
  readonly display: {
    readonly bounds: WindowRect;
    readonly workArea: WindowRect;
  };
}

const ZERO_INSETS: WindowInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const MIN_TASKBAR_OVERLAP_PX = 20;

const findDisplayForFrame = (frame: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): Display => {
  const displays = Screen.getAllDisplays();
  if (displays.length === 0) {
    return Screen.getPrimaryDisplay();
  }
  const centerX = frame.x + frame.width / 2;
  const centerY = frame.y + frame.height / 2;
  const containing = displays.find(
    (d) =>
      centerX >= d.bounds.x &&
      centerX < d.bounds.x + d.bounds.width &&
      centerY >= d.bounds.y &&
      centerY < d.bounds.y + d.bounds.height,
  );
  return containing ?? Screen.getPrimaryDisplay();
};

const computeEdgeInset = (taskbarBand: number, frameOverflow: number): number => {
  if (taskbarBand < MIN_TASKBAR_OVERLAP_PX || frameOverflow < MIN_TASKBAR_OVERLAP_PX) {
    return 0;
  }
  return Math.min(taskbarBand, frameOverflow);
};

export const computeMaximizedWorkAreaInsets = (
  input: MaximizedWorkAreaInsetsInput,
): WindowInsets => {
  if (input.platform !== "win32" || !input.maximized || input.fullScreen) {
    return ZERO_INSETS;
  }
  const { frame, display } = input;
  const { bounds, workArea } = display;
  if (bounds.width <= 0 || bounds.height <= 0 || workArea.width <= 0 || workArea.height <= 0) {
    return ZERO_INSETS;
  }

  const boundsRight = bounds.x + bounds.width;
  const boundsBottom = bounds.y + bounds.height;
  const workRight = workArea.x + workArea.width;
  const workBottom = workArea.y + workArea.height;
  const frameRight = frame.x + frame.width;
  const frameBottom = frame.y + frame.height;

  return {
    top: computeEdgeInset(Math.round(workArea.y - bounds.y), Math.round(workArea.y - frame.y)),
    left: computeEdgeInset(Math.round(workArea.x - bounds.x), Math.round(workArea.x - frame.x)),
    right: computeEdgeInset(
      Math.round(boundsRight - workRight),
      Math.round(frameRight - workRight),
    ),
    bottom: computeEdgeInset(
      Math.round(boundsBottom - workBottom),
      Math.round(frameBottom - workBottom),
    ),
  };
};

const resolveMaximizedWorkAreaInsets = (
  mainWindow: WindowControlsHost,
  maximized: boolean,
): WindowInsets => {
  if (process.platform !== "win32" || !maximized || mainWindow.isFullScreen()) {
    return ZERO_INSETS;
  }
  const frame = mainWindow.getFrame();
  const display = findDisplayForFrame(frame);
  return computeMaximizedWorkAreaInsets({
    platform: process.platform,
    maximized,
    fullScreen: false,
    frame,
    display,
  });
};

// AppKit puts the close button's 14×16 frame at (7, 6), and Electrobun adds trafficLightOffset to that origin.
const APPKIT_CLOSE_BUTTON_CENTER = { x: 7 + 14 / 2, y: 6 + 16 / 2 };

export const DESKTOP_WINDOW_CHROME = {
  titleBarStyle: "hiddenInset" as const,
  trafficLightOffset: {
    x: MAC_TRAFFIC_LIGHTS.centerX - APPKIT_CLOSE_BUTTON_CENTER.x,
    y: MAC_TRAFFIC_LIGHTS.centerY - APPKIT_CLOSE_BUTTON_CENTER.y,
  },
};

export const attachWindowControls = (
  mainWindow: WindowControlsHost,
  options?: {
    readonly updater?: DesktopUpdaterController;
    readonly voiceHotkey?: GlobalVoiceHotkeyController;
    readonly voiceHud?: VoiceHudController;
    readonly runtime?: DesktopRuntimeBridgeController;
    readonly fileSaver?: DesktopFileSaver;
    readonly onHostCommandError?: (kind: string, error: unknown) => void;
    readonly onRendererError?: (report: RendererErrorReport) => void;
  },
): void => {
  applyDesktopWindowIcon(mainWindow);

  let lastPushedPayload: string | null = null;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let maximizeTimer: ReturnType<typeof setTimeout> | null = null;

  const emitToWebview = (payload: unknown): void => {
    const webview = mainWindow.webview;
    if (!webview) return;
    try {
      webview.executeJavascript(`window.__scuttleDesktopEmit?.(${JSON.stringify(payload)});`);
    } catch {
      // Ignore if webview is navigating or already disposed.
    }
  };

  const emitAsyncReply = <T>(
    replyKind: string,
    requestId: string | undefined,
    task: (() => Promise<T>) | null,
    buildPayload?: (value: T) => Record<string, unknown>,
  ): void => {
    if (!task) {
      if (requestId) emitToWebview({ kind: replyKind, requestId });
      return;
    }
    void Promise.resolve()
      .then(task)
      .then(
        (value) => {
          if (!requestId) return;
          emitToWebview({
            kind: replyKind,
            requestId,
            ...(buildPayload ? buildPayload(value) : {}),
          });
        },
        (err: unknown) => {
          if (!requestId) return;
          emitToWebview({
            kind: replyKind,
            requestId,
            error: err instanceof Error ? err.message : String(err),
          });
        },
      );
  };

  const pushUpdateState = (): void => {
    if (!options?.updater) return;
    emitToWebview({ kind: "update-state", state: options.updater.getState() });
  };

  const pushRuntimeState = (): void => {
    if (!options?.runtime) return;
    emitToWebview({ kind: "runtime-state", state: options.runtime.getState() });
  };

  const unsubscribeUpdater = options?.updater?.subscribe((next) => {
    emitToWebview({ kind: "update-state", state: next });
  });
  const unsubscribeRuntime = options?.runtime?.subscribe((next) => {
    emitToWebview({ kind: "runtime-state", state: next });
  });

  const pushWindowState = (force = false): void => {
    let maximized = false;
    let insets = ZERO_INSETS;
    try {
      maximized = mainWindow.isMaximized();
      insets = resolveMaximizedWorkAreaInsets(mainWindow, maximized);
    } catch {
      return;
    }
    const webview = mainWindow.webview;
    if (!webview) {
      return;
    }
    const payload = JSON.stringify({
      kind: "window-state",
      maximized,
      insets,
    });
    if (!force && payload === lastPushedPayload) {
      return;
    }
    lastPushedPayload = payload;
    try {
      webview.executeJavascript(`window.__scuttleDesktopEmit?.(${payload});`);
    } catch {
      // Ignore if webview is navigating or already disposed.
    }
  };

  const schedulePush = (): void => {
    if (pushTimer !== null) {
      return;
    }
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushWindowState(false);
    }, 16);
  };

  mainWindow.on("resize", schedulePush);

  mainWindow.on("move", () => {
    if (process.platform === "win32") {
      schedulePush();
    }
  });

  mainWindow.on("close", () => {
    if (pushTimer !== null) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    if (maximizeTimer !== null) {
      clearTimeout(maximizeTimer);
      maximizeTimer = null;
    }
    unsubscribeUpdater?.();
    unsubscribeRuntime?.();
  });

  mainWindow.webview?.on("dom-ready", () => {
    pushWindowState(true);
    pushUpdateState();
    pushRuntimeState();
  });

  Electrobun.events.on(`host-message-${mainWindow.webviewId}`, (event: unknown) => {
    const detail = (event as { readonly data?: { readonly detail?: unknown } } | null)?.data
      ?.detail;
    const command = parseHostCommand(detail);
    if (command === null) return;

    try {
      runHostCommand(command);
    } catch (error) {
      options?.onHostCommandError?.(command.kind, error);
    }
  });

  const runHostCommand = (command: HostCommand): void => {
    switch (command.kind) {
      case "window.minimize":
        mainWindow.minimize();
        break;
      case "window.toggleMaximize":
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
        pushWindowState(false);
        if (maximizeTimer !== null) {
          clearTimeout(maximizeTimer);
        }
        maximizeTimer = setTimeout(() => {
          maximizeTimer = null;
          pushWindowState(false);
        }, 60);
        break;
      case "window.close":
        mainWindow.requestClose();
        break;
      case "window.sync":
        pushWindowState(true);
        break;
      case "open-external":
        Utils.openExternal(command.url);
        break;
      case "updater.sync":
        pushUpdateState();
        break;
      case "updater.check":
        emitAsyncReply(
          "updater-reply",
          command.requestId,
          options?.updater ? () => options.updater!.checkForUpdate() : null,
          (state) => ({ state }),
        );
        break;
      case "updater.download":
        emitAsyncReply(
          "updater-reply",
          command.requestId,
          options?.updater ? () => options.updater!.downloadUpdate() : null,
          (state) => ({ state }),
        );
        break;
      case "updater.apply":
        emitAsyncReply(
          "updater-reply",
          command.requestId,
          options?.updater ? () => options.updater!.applyUpdate() : null,
        );
        break;
      case "updater.setTrack":
        emitAsyncReply(
          "updater-reply",
          command.requestId,
          options?.updater ? () => options.updater!.setTrack(command.track) : null,
          (state) => ({ state }),
        );
        break;
      case "voice.setGlobalShortcut": {
        const result = options?.voiceHotkey
          ? options.voiceHotkey.setShortcut({
              enabled: command.enabled,
              accelerator: command.accelerator,
            })
          : { registered: false, accelerator: null };
        if (command.requestId) {
          emitToWebview({
            kind: "voice-shortcut-reply",
            requestId: command.requestId,
            result,
          });
        }
        break;
      }
      case "voice.hud":
        options?.voiceHud?.setState(command.state);
        break;
      case "file.save":
        emitAsyncReply(
          "file-save-reply",
          command.requestId,
          options?.fileSaver ? () => options.fileSaver!.save(command) : null,
          (saved) => ({ saved }),
        );
        break;
      case "file.save.invalid":
        emitToWebview({
          kind: "file-save-reply",
          requestId: command.requestId,
          error: "The desktop app rejected the file to save. Check that it is under 32 MB.",
        });
        break;
      case "runtime.sync":
        pushRuntimeState();
        break;
      case "runtime.set":
        emitAsyncReply(
          "runtime-reply",
          command.requestId,
          options?.runtime
            ? () =>
                options.runtime!.setPreference({ mode: command.mode, wslDistro: command.wslDistro })
            : null,
          (state) => ({ state }),
        );
        break;
      case "renderer.error":
        options?.onRendererError?.(command.report);
        break;
    }
  };
};
