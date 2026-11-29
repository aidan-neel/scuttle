import * as Schema from "effect/Schema";
import type {
  DesktopVoiceHotkeyEvent,
  DesktopVoiceShortcutResult,
  VoiceHudState,
} from "./speech.ts";
import type { DesktopUpdateState } from "./update.ts";

export const DesktopPlatform = Schema.Literals(["darwin", "linux", "win32"]);
export type DesktopPlatform = typeof DesktopPlatform.Type;

export const DesktopInfo = Schema.Struct({
  platform: DesktopPlatform,
  appVersion: Schema.String,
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
});
export type DesktopRuntimeState = typeof DesktopRuntimeState.Type;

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

export interface DesktopBridge {
  readonly info?: DesktopInfo;
  readonly getDesktopInfo: () => Promise<DesktopInfo>;
  readonly openExternal: (url: string) => Promise<void>;
  readonly minimizeWindow?: () => Promise<void>;
  readonly toggleMaximizeWindow?: () => Promise<void>;
  readonly closeWindow?: () => Promise<void>;
  readonly getWindowState?: () => Promise<DesktopWindowState>;
  readonly onWindowStateChange?: (listener: (state: DesktopWindowState) => void) => () => void;
  readonly showNotification?: (input: {
    readonly title: string;
    readonly body: string;
    readonly tag?: string;
  }) => Promise<void>;
  readonly getUpdateState?: () => Promise<DesktopUpdateState>;
  readonly checkForDesktopUpdate?: () => Promise<DesktopUpdateState>;
  readonly downloadDesktopUpdate?: () => Promise<DesktopUpdateState>;
  readonly applyDesktopUpdate?: () => Promise<void>;
  readonly onUpdateStateChange?: (listener: (state: DesktopUpdateState) => void) => () => void;
  readonly setVoiceGlobalShortcut?: (input: {
    readonly enabled: boolean;
    readonly accelerator: string | null;
  }) => Promise<DesktopVoiceShortcutResult>;
  readonly onVoiceHotkey?: (listener: (event: DesktopVoiceHotkeyEvent) => void) => () => void;
  readonly setVoiceHudState?: (state: VoiceHudState) => Promise<void>;
  readonly getRuntimeState?: () => Promise<DesktopRuntimeState>;
  readonly setRuntimePreference?: (input: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => Promise<DesktopRuntimeState>;
  readonly onRuntimeStateChange?: (listener: (state: DesktopRuntimeState) => void) => () => void;
}
