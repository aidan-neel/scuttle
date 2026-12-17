import * as Schema from "effect/Schema";
import type {
  DesktopVoiceHotkeyEvent,
  DesktopVoiceShortcutResult,
  VoiceHudState,
} from "./speech.ts";
import type {
  LensErrorEvent,
  LensShortcutResult,
  LensSubmitPayload,
  LensTargetThread,
} from "./lens.ts";
import type { DesktopUpdateState, DesktopUpdateTrack } from "./update.ts";

export const DesktopPlatform = Schema.Literals(["darwin", "linux", "win32"]);
export type DesktopPlatform = typeof DesktopPlatform.Type;

export const DesktopBuildFlavor = Schema.Literals(["stable", "dev", "dev-server"]);
export type DesktopBuildFlavor = typeof DesktopBuildFlavor.Type;

export const DesktopInfo = Schema.Struct({
  platform: DesktopPlatform,
  appVersion: Schema.String,
  flavor: Schema.optionalKey(DesktopBuildFlavor),
  serverUrl: Schema.String,
});
export type DesktopInfo = typeof DesktopInfo.Type;

export const DesktopBackendMode = Schema.Literals(["local", "wsl"]);
export type DesktopBackendMode = typeof DesktopBackendMode.Type;

export const DesktopWslDistro = Schema.Struct({
  name: Schema.String,
  isDefault: Schema.Boolean,
  state: Schema.String,
  version: Schema.Number,
});
export type DesktopWslDistro = typeof DesktopWslDistro.Type;

export const DesktopRuntimeState = Schema.Struct({
  mode: DesktopBackendMode,
  activeMode: DesktopBackendMode,
  preferredWslDistro: Schema.NullOr(Schema.String),
  activeWslDistro: Schema.NullOr(Schema.String),
  availableDistros: Schema.Array(DesktopWslDistro),
  wslAvailable: Schema.Boolean,
  switching: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  preferenceChosen: Schema.Boolean,
});
export type DesktopRuntimeState = typeof DesktopRuntimeState.Type;

export const DesktopBackgroundServiceStatus = Schema.Literals([
  "running",
  "stopped",
  "not-installed",
  "unsupported",
]);
export type DesktopBackgroundServiceStatus = typeof DesktopBackgroundServiceStatus.Type;

export const DesktopBackgroundServiceState = Schema.Struct({
  supported: Schema.Boolean,
  enabled: Schema.Boolean,
  status: DesktopBackgroundServiceStatus,
  attached: Schema.Boolean,
  definitionPath: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
});
export type DesktopBackgroundServiceState = typeof DesktopBackgroundServiceState.Type;

export const DESKTOP_SAVE_FILE_MAX_BYTES = 32 * 1024 * 1024;

export const DesktopSaveFileInput = Schema.Struct({
  fileName: Schema.String.check(Schema.isMaxLength(1024)),
  base64: Schema.String.check(Schema.isMaxLength(Math.ceil(DESKTOP_SAVE_FILE_MAX_BYTES / 3) * 4)),
});
export type DesktopSaveFileInput = typeof DesktopSaveFileInput.Type;

export const DesktopSavedFile = Schema.Struct({
  path: Schema.String,
  fileName: Schema.String,
});
export type DesktopSavedFile = typeof DesktopSavedFile.Type;

export interface DesktopWindowInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface DesktopWindowState {
  readonly maximized: boolean;
  readonly insets: DesktopWindowInsets;
}

/**
 * Where the macOS traffic lights sit, in CSS pixels from the window's top-left corner. `centerY` is
 * the centerline of every top row: the 0.5rem shell gutter, the 1px canvas border, then half of a
 * 2.75rem header. `reservedWidth` is the strip the web UI keeps clear for the three buttons.
 */
export const MAC_TRAFFIC_LIGHTS = { centerX: 28, centerY: 31, reservedWidth: 80 } as const;

export interface DesktopBridge {
  readonly info?: DesktopInfo;
  readonly getDesktopInfo: () => Promise<DesktopInfo>;
  readonly openExternal: (url: string) => Promise<void>;
  readonly openFolder?: (path: string) => Promise<void>;
  readonly saveFile?: (input: DesktopSaveFileInput) => Promise<DesktopSavedFile>;
  readonly minimizeWindow?: () => Promise<void>;
  readonly toggleMaximizeWindow?: () => Promise<void>;
  readonly endWindowMove?: () => Promise<void>;
  readonly closeWindow?: () => Promise<void>;
  readonly getWindowState?: () => Promise<DesktopWindowState>;
  readonly onWindowStateChange?: (listener: (state: DesktopWindowState) => void) => () => void;
  readonly onNavigate?: (listener: (href: string) => void) => () => void;
  readonly onBeforeQuit?: (listener: () => void) => () => void;
  readonly getUpdateState?: () => Promise<DesktopUpdateState>;
  readonly checkForDesktopUpdate?: () => Promise<DesktopUpdateState>;
  readonly downloadDesktopUpdate?: () => Promise<DesktopUpdateState>;
  readonly applyDesktopUpdate?: () => Promise<void>;
  readonly setUpdateTrack?: (track: DesktopUpdateTrack) => Promise<DesktopUpdateState>;
  readonly onUpdateStateChange?: (listener: (state: DesktopUpdateState) => void) => () => void;
  readonly setVoiceGlobalShortcut?: (input: {
    readonly enabled: boolean;
    readonly accelerator: string | null;
  }) => Promise<DesktopVoiceShortcutResult>;
  readonly onVoiceHotkey?: (listener: (event: DesktopVoiceHotkeyEvent) => void) => () => void;
  readonly setVoiceHudState?: (state: VoiceHudState) => Promise<void>;
  readonly setLensGlobalShortcut?: (input: {
    readonly enabled: boolean;
    readonly accelerator: string | null;
  }) => Promise<LensShortcutResult>;
  readonly setLensTarget?: (target: LensTargetThread) => Promise<void>;
  readonly triggerLensCapture?: () => Promise<void>;
  readonly onLensSubmit?: (listener: (payload: LensSubmitPayload) => void) => () => void;
  readonly onLensError?: (listener: (error: LensErrorEvent) => void) => () => void;
  readonly getRuntimeState?: () => Promise<DesktopRuntimeState>;
  readonly restartBackend?: () => Promise<DesktopRuntimeState>;
  readonly setRuntimePreference?: (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => Promise<DesktopRuntimeState>;
  readonly onRuntimeStateChange?: (listener: (state: DesktopRuntimeState) => void) => () => void;
  readonly getBackgroundServiceState?: () => Promise<DesktopBackgroundServiceState>;
  readonly setBackgroundServiceEnabled?: (
    enabled: boolean,
  ) => Promise<DesktopBackgroundServiceState>;
  readonly onBackgroundServiceStateChange?: (
    listener: (state: DesktopBackgroundServiceState) => void,
  ) => () => void;
  readonly getKeepRunningInBackground?: () => Promise<boolean>;
  readonly setKeepRunningInBackground?: (enabled: boolean) => Promise<boolean>;
  readonly onMovedToBackground?: (listener: () => void) => () => void;
}
