import {
  type DesktopBackendMode,
  DesktopReleaseTrack,
  DesktopSaveFileInput,
  type VoiceHudState,
} from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parseVoiceHudState } from "./voiceHud.ts";

const SaveFileCommand = Schema.Struct({
  ...DesktopSaveFileInput.fields,
  kind: Schema.Literal("file.save"),
  requestId: Schema.String,
});

const decodeSaveFileCommand = (raw: unknown) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(SaveFileCommand)(raw));

const SetTrackCommand = Schema.Struct({
  kind: Schema.Literal("updater.setTrack"),
  requestId: Schema.optionalKey(Schema.String),
  track: DesktopReleaseTrack,
});

const decodeSetTrackCommand = (raw: unknown) =>
  Option.getOrNull(Schema.decodeUnknownOption(SetTrackCommand)(raw));

const RENDERER_ERROR_FIELD_MAX = 8_000;
const RendererErrorCommand = Schema.Struct({
  kind: Schema.Literal("renderer.error"),
  report: Schema.Struct({
    source: Schema.Literals(["error", "unhandledrejection"]),
    message: Schema.String.check(Schema.isMaxLength(RENDERER_ERROR_FIELD_MAX)),
    stack: Schema.NullOr(Schema.String.check(Schema.isMaxLength(RENDERER_ERROR_FIELD_MAX))),
    url: Schema.String.check(Schema.isMaxLength(2_048)),
  }),
});
export type RendererErrorReport = typeof RendererErrorCommand.Type.report;

const decodeRendererErrorCommand = (raw: unknown) =>
  Option.getOrNull(Schema.decodeUnknownOption(RendererErrorCommand)(raw));

export type HostCommand =
  | { readonly kind: "window.minimize" }
  | { readonly kind: "window.toggleMaximize" }
  | { readonly kind: "window.close" }
  | { readonly kind: "window.sync" }
  | { readonly kind: "open-external"; readonly url: string }
  | { readonly kind: "updater.sync" }
  | { readonly kind: "updater.check"; readonly requestId?: string }
  | { readonly kind: "updater.download"; readonly requestId?: string }
  | { readonly kind: "updater.apply"; readonly requestId?: string }
  | typeof SetTrackCommand.Type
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
  | { readonly kind: "voice.hud"; readonly state: VoiceHudState }
  | typeof SaveFileCommand.Type
  | typeof RendererErrorCommand.Type
  | { readonly kind: "file.save.invalid"; readonly requestId: string };

export const parseHostCommand = (raw: unknown): HostCommand | null => {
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
  if (kind === "updater.setTrack") {
    return decodeSetTrackCommand(raw);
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
  if (kind === "file.save") {
    const requestId = (raw as { readonly requestId?: unknown }).requestId;
    const command = decodeSaveFileCommand(raw);
    if (command !== undefined) return command;
    return typeof requestId === "string" ? { kind: "file.save.invalid", requestId } : null;
  }
  if (kind === "renderer.error") {
    return decodeRendererErrorCommand(raw);
  }
  if (kind === "voice.hud") {
    const state = parseVoiceHudState((raw as { readonly state?: unknown }).state);
    if (state !== null) {
      return { kind, state };
    }
  }
  return null;
};
