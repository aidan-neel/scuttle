import type { VoiceHudPhase, VoiceHudState } from "@scuttle/contracts";
import type { BrowserWindow as ElectrobunBrowserWindow, Display, Screen } from "electrobun/bun";
import { buildVoiceHudHtml } from "./voiceHudHtml.ts";

const HUD_WIDTH = 320;
const HUD_HEIGHT = 56;
const HUD_BOTTOM_MARGIN = 18;
const INSERTED_HIDE_DELAY_MS = 1400;
const ERROR_HIDE_DELAY_MS = 2500;

const VALID_PHASES = new Set<VoiceHudPhase>([
  "idle",
  "preparing",
  "recording",
  "transcribing",
  "inserted",
  "error",
]);

export interface VoiceHudWindow {
  readonly setAlwaysOnTop: (alwaysOnTop: boolean) => void;
  readonly setVisibleOnAllWorkspaces?: (visible: boolean) => void;
  readonly setPosition?: (x: number, y: number) => void;
  readonly showInactive: () => void;
  readonly hide: () => void;
  readonly close: () => void;
  readonly on?: (event: "close", listener: () => void) => void;
  readonly webview?: {
    readonly on: (event: "dom-ready", listener: () => void) => void;
    readonly executeJavascript: (js: string) => void;
  };
}

export interface VoiceHudDeps {
  readonly createWindow?: (options: {
    readonly html: string;
    readonly frame: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  }) => VoiceHudWindow | null;
  readonly getPrimaryDisplay?: () => Pick<Display, "bounds" | "workArea">;
  readonly insertedHideDelayMs?: number;
  readonly errorHideDelayMs?: number;
}

export interface VoiceHudController {
  readonly setState: (state: VoiceHudState) => void;
  readonly getState: () => VoiceHudState;
  readonly isVisible: () => boolean;
  readonly dispose: () => void;
}

export { buildVoiceHudHtml };

export const parseVoiceHudState = (raw: unknown): VoiceHudState | null => {
  if (typeof raw !== "object" || raw === null || !("phase" in raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const phase = obj["phase"];
  if (typeof phase !== "string" || !VALID_PHASES.has(phase as VoiceHudPhase)) {
    return null;
  }
  const level = obj["level"];
  const elapsedMs = obj["elapsedMs"];
  const preview = obj["preview"];
  const detail = obj["detail"];
  const skillLabel = obj["skillLabel"];
  return {
    phase: phase as VoiceHudPhase,
    ...(typeof level === "number" && Number.isFinite(level) ? { level } : {}),
    ...(typeof elapsedMs === "number" && Number.isFinite(elapsedMs) ? { elapsedMs } : {}),
    ...(typeof preview === "string" ? { preview } : {}),
    ...(typeof detail === "string" ? { detail } : {}),
    ...(typeof skillLabel === "string" ? { skillLabel } : {}),
  };
};

export const computeVoiceHudFrame = (
  display?: Pick<Display, "bounds" | "workArea">,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } => {
  const workArea =
    display && display.workArea.width > 0 && display.workArea.height > 0
      ? display.workArea
      : display && display.bounds.width > 0 && display.bounds.height > 0
        ? display.bounds
        : { x: 0, y: 0, width: 1280, height: 800 };
  return {
    x: Math.round(workArea.x + (workArea.width - HUD_WIDTH) / 2),
    y: Math.round(workArea.y + workArea.height - HUD_HEIGHT - HUD_BOTTOM_MARGIN),
    width: HUD_WIDTH,
    height: HUD_HEIGHT,
  };
};

const loadElectrobun = (): {
  readonly BrowserWindow: typeof ElectrobunBrowserWindow;
  readonly Screen: typeof Screen;
} => require("electrobun/bun");

const defaultCreateHudWindow: NonNullable<VoiceHudDeps["createWindow"]> = ({ html, frame }) => {
  const { BrowserWindow } = loadElectrobun();
  return new BrowserWindow({
    title: "Scuttle Voice",
    url: null,
    html,
    preload: null,
    titleBarStyle: "hidden",
    transparent: true,
    passthrough: true,
    hidden: true,
    activate: false,
    frame,
    styleMask: {
      Borderless: true,
      Titled: false,
      Closable: false,
      Miniaturizable: false,
      Resizable: false,
      FullSizeContentView: true,
      UtilityWindow: true,
      NonactivatingPanel: true,
      HUDWindow: true,
    },
  });
};

export const createVoiceHudController = (deps: VoiceHudDeps = {}): VoiceHudController => {
  const createWindow = deps.createWindow ?? defaultCreateHudWindow;
  const getPrimaryDisplay =
    deps.getPrimaryDisplay ?? (() => loadElectrobun().Screen.getPrimaryDisplay());
  const insertedHideDelayMs = deps.insertedHideDelayMs ?? INSERTED_HIDE_DELAY_MS;
  const errorHideDelayMs = deps.errorHideDelayMs ?? ERROR_HIDE_DELAY_MS;

  let disposed = false;
  let win: VoiceHudWindow | null = null;
  let webviewReady = false;
  let visible = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let currentState: VoiceHudState = { phase: "idle" };

  const clearHideTimer = (): void => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  const pushState = (state: VoiceHudState): void => {
    if (!win || !webviewReady) {
      return;
    }
    try {
      win.webview?.executeJavascript(`window.__updateVoiceHud?.(${JSON.stringify(state)});`);
    } catch {
      // Ignore execution failures during teardown.
    }
  };

  const hideHud = (): void => {
    visible = false;
    if (!win) {
      return;
    }
    try {
      win.hide();
    } catch {
      // Ignore native hide errors.
    }
  };

  const getFrameSafely = () => {
    try {
      return computeVoiceHudFrame(getPrimaryDisplay());
    } catch {
      return computeVoiceHudFrame();
    }
  };

  const ensureWindow = (): VoiceHudWindow | null => {
    if (win) {
      return win;
    }
    try {
      const created = createWindow({
        html: buildVoiceHudHtml(currentState),
        frame: getFrameSafely(),
      });
      if (!created) {
        return null;
      }
      win = created;
      webviewReady = false;
      created.webview?.on("dom-ready", () => {
        if (disposed || win !== created) {
          return;
        }
        webviewReady = true;
        if (currentState.phase !== "idle") {
          pushState(currentState);
        }
      });
      created.on?.("close", () => {
        if (win === created) {
          win = null;
          webviewReady = false;
          visible = false;
        }
      });
      return created;
    } catch {
      win = null;
      webviewReady = false;
      return null;
    }
  };

  const scheduleAutoHide = (delayMs: number): void => {
    clearHideTimer();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (disposed) {
        return;
      }
      currentState = { phase: "idle" };
      hideHud();
    }, delayMs);
  };

  return {
    setState: (next) => {
      if (disposed) {
        return;
      }
      clearHideTimer();
      currentState = next;
      if (next.phase === "idle") {
        hideHud();
        return;
      }
      const hudWindow = ensureWindow();
      if (!hudWindow) {
        return;
      }
      pushState(next);
      if (!visible) {
        try {
          const frame = getFrameSafely();
          hudWindow.setPosition?.(frame.x, frame.y);
          hudWindow.setAlwaysOnTop(true);
          hudWindow.setVisibleOnAllWorkspaces?.(true);
          hudWindow.showInactive();
          visible = true;
        } catch {
          // Ignore headless or platform show failures.
        }
      }
      if (next.phase === "inserted") {
        scheduleAutoHide(insertedHideDelayMs);
      } else if (next.phase === "error") {
        scheduleAutoHide(errorHideDelayMs);
      }
    },
    getState: () => currentState,
    isVisible: () => visible,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      clearHideTimer();
      visible = false;
      webviewReady = false;
      const target = win;
      win = null;
      if (target) {
        try {
          target.close();
        } catch {
          // Ignore close errors during shutdown.
        }
      }
    },
  };
};
