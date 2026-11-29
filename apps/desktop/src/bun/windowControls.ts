import type { DesktopBackendMode, DesktopRuntimeState, VoiceHudState } from "@scuttle/contracts";
import type { Pointer } from "bun:ffi";
import Electrobun, { type Display, Screen, Utils } from "electrobun/bun";
import type { DesktopUpdaterController } from "./desktopUpdater.ts";
import type { GlobalVoiceHotkeyController } from "./globalVoiceHotkey.ts";
import { parseVoiceHudState, type VoiceHudController } from "./voiceHud.ts";
import { applyDesktopWindowIcon } from "./windowIcon.ts";

export interface WindowControlsWebview {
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

export interface DesktopRuntimeBridgeController {
  readonly getState: () => DesktopRuntimeState;
  readonly subscribe: (listener: (state: DesktopRuntimeState) => void) => () => void;
  readonly setPreference: (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => Promise<DesktopRuntimeState>;
}

type HostCommand =
  | { readonly kind: "window.minimize" }
  | { readonly kind: "window.toggleMaximize" }
  | { readonly kind: "window.close" }
  | { readonly kind: "window.sync" }
  | { readonly kind: "open-external"; readonly url: string }
  | { readonly kind: "updater.sync" }
  | { readonly kind: "updater.check"; readonly requestId?: string }
  | { readonly kind: "updater.download"; readonly requestId?: string }
  | { readonly kind: "updater.apply"; readonly requestId?: string }
  | { readonly kind: "runtime.sync" }
  | {
      readonly kind: "runtime.set";
      readonly requestId?: string;
      readonly mode: DesktopBackendMode;
      readonly wslDistro: string | null;
    }
  | {
      readonly kind: "voice.setGlobalShortcut";
      readonly requestId?: string;
      readonly enabled: boolean;
      readonly accelerator: string | null;
    }
  | { readonly kind: "voice.hud"; readonly state: VoiceHudState };

export interface WindowInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface WindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MaximizedWorkAreaInsetsInput {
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

const parseHostCommand = (raw: unknown): HostCommand | null => {
  if (typeof raw !== "object" || raw === null || !("kind" in raw)) {
    return null;
  }
  const kind = (raw as { readonly kind?: unknown }).kind;
  if (
    kind === "window.minimize" ||
    kind === "window.toggleMaximize" ||
    kind === "window.close" ||
    kind === "window.sync" ||
    kind === "updater.sync" ||
    kind === "runtime.sync"
  ) {
    return { kind };
  }
  if (kind === "runtime.set") {
    const obj = raw as {
      readonly requestId?: unknown;
      readonly mode?: unknown;
      readonly wslDistro?: unknown;
    };
    const mode = obj.mode === "wsl" ? "wsl" : obj.mode === "local" ? "local" : null;
    if (mode === null) return null;
    const wslDistro =
      typeof obj.wslDistro === "string" && obj.wslDistro.trim().length > 0
        ? obj.wslDistro.trim()
        : null;
    return {
      kind,
      ...(typeof obj.requestId === "string" ? { requestId: obj.requestId } : {}),
      mode,
      wslDistro,
    };
  }
  if (kind === "updater.check" || kind === "updater.download" || kind === "updater.apply") {
    const requestId = (raw as { readonly requestId?: unknown }).requestId;
    return typeof requestId === "string" ? { kind, requestId } : { kind };
  }
  if (kind === "open-external") {
    const url = (raw as { readonly url?: unknown }).url;
    if (typeof url === "string" && /^https?:\/\//i.test(url)) {
      return { kind, url };
    }
  }
  if (kind === "voice.setGlobalShortcut") {
    const obj = raw as {
      readonly requestId?: unknown;
      readonly enabled?: unknown;
      readonly accelerator?: unknown;
    };
    const enabled = typeof obj.enabled === "boolean" ? obj.enabled : false;
    const accelerator = typeof obj.accelerator === "string" ? obj.accelerator : null;
    return {
      kind,
      ...(typeof obj.requestId === "string" ? { requestId: obj.requestId } : {}),
      enabled,
      accelerator,
    };
  }
  if (kind === "voice.hud") {
    const state = parseVoiceHudState((raw as { readonly state?: unknown }).state);
    if (state !== null) {
      return { kind, state };
    }
  }
  return null;
};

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

export const DESKTOP_WINDOW_CHROME = {
  titleBarStyle: "hiddenInset" as const,
  trafficLightOffset: { x: 14, y: 14 },
};

export const attachWindowControls = (
  mainWindow: WindowControlsHost,
  options?: {
    readonly updater?: DesktopUpdaterController;
    readonly voiceHotkey?: GlobalVoiceHotkeyController;
    readonly voiceHud?: VoiceHudController;
    readonly runtime?: DesktopRuntimeBridgeController;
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
    void task().then(
      (value) => {
        if (!requestId) return;
        emitToWebview({ kind: replyKind, requestId, ...(buildPayload ? buildPayload(value) : {}) });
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
    }
  });
};
