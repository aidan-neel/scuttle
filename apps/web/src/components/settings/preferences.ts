import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import {
  applyFonts,
  DEFAULT_DISPLAY_FONT,
  DEFAULT_MONO_FONT,
  DEFAULT_SANS_FONT,
  DisplayFontId,
  MonoFontId,
  SansFontId,
} from "@/lib/fonts.ts";
import {
  applyTheme,
  DEFAULT_THEME_ID,
  getTheme,
  type ThemeDefinition,
  ThemeId,
} from "@/lib/themes.ts";
import { MicrophoneChoice } from "@/speech/microphoneModel.ts";

const STORAGE_KEY = "scuttle.preferences.v1";
const CHANGE_EVENT = "scuttle:preferences-changed";

export const EnterBehavior = Schema.Literals(["enter", "mod-enter"]);
export type EnterBehavior = typeof EnterBehavior.Type;

export const ActiveTurnDispatch = Schema.Literals(["steer", "queue"]);
export type ActiveTurnDispatch = typeof ActiveTurnDispatch.Type;

const StoredPreferences = Schema.Struct({
  enterBehavior: Schema.optionalKey(EnterBehavior),
  activeTurnDispatch: Schema.optionalKey(ActiveTurnDispatch),
  microphone: Schema.optionalKey(Schema.NullOr(MicrophoneChoice)),
  ditherBackground: Schema.optionalKey(Schema.Boolean),
  theme: Schema.optionalKey(ThemeId),
  sansFont: Schema.optionalKey(SansFontId),
  displayFont: Schema.optionalKey(DisplayFontId),
  monoFont: Schema.optionalKey(MonoFontId),
  compactAtByWindow: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
  notifyOnTurnComplete: Schema.optionalKey(Schema.Boolean),
  soundOnTurnComplete: Schema.optionalKey(Schema.Boolean),
  notifyOnlyWhenUnfocused: Schema.optionalKey(Schema.Boolean),
});

export interface Preferences {
  readonly enterBehavior: EnterBehavior;
  readonly activeTurnDispatch: ActiveTurnDispatch;
  readonly microphone: MicrophoneChoice | null;
  readonly ditherBackground: boolean;
  readonly theme: ThemeId;
  readonly sansFont: SansFontId;
  readonly displayFont: DisplayFontId;
  readonly monoFont: MonoFontId;
  readonly compactAtByWindow: Readonly<Record<string, number>>;
  readonly notifyOnTurnComplete: boolean;
  readonly soundOnTurnComplete: boolean;
  readonly notifyOnlyWhenUnfocused: boolean;
}

const DEFAULTS: Preferences = {
  enterBehavior: "enter",
  activeTurnDispatch: "steer",
  microphone: null,
  ditherBackground: true,
  theme: DEFAULT_THEME_ID,
  sansFont: DEFAULT_SANS_FONT,
  displayFont: DEFAULT_DISPLAY_FONT,
  monoFont: DEFAULT_MONO_FONT,
  compactAtByWindow: {},
  notifyOnTurnComplete: true,
  soundOnTurnComplete: true,
  notifyOnlyWhenUnfocused: true,
};

const decodeStored = Schema.decodeUnknownOption(StoredPreferences);

const parsePreferences = (raw: string | null): Preferences => {
  if (raw === null) return DEFAULTS;
  try {
    const stored = decodeStored(JSON.parse(raw));
    return Option.isSome(stored) ? { ...DEFAULTS, ...stored.value } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
};

let cache: { readonly raw: string | null; readonly value: Preferences } = {
  raw: null,
  value: DEFAULTS,
};

const readRaw = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export const readPreferences = (): Preferences => {
  const raw = readRaw();
  if (raw !== cache.raw) cache = { raw, value: parsePreferences(raw) };
  return cache.value;
};

export const writePreference = <Key extends keyof Preferences>(
  key: Key,
  value: Preferences[Key],
): void => {
  const next = { ...readPreferences(), [key]: value };
  if (key === "theme") {
    applyTheme(next.theme);
  }
  if (key === "sansFont" || key === "displayFont" || key === "monoFont") {
    applyFonts(next);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

export const initTheme = (): void => {
  const prefs = readPreferences();
  applyTheme(prefs.theme);
  applyFonts(prefs);
};

const subscribe = (onChange: () => void) => {
  const handleStorage = () => {
    const prefs = readPreferences();
    applyTheme(prefs.theme);
    applyFonts(prefs);
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
};

export const usePreferences = (): Preferences =>
  useSyncExternalStore(subscribe, readPreferences, () => DEFAULTS);

export const useDitherBackground = (): boolean => usePreferences().ditherBackground;

export const useTheme = (): ThemeDefinition => getTheme(usePreferences().theme);

export const useCompactAtOverride = (windowTokens: number): number | null => {
  const value = usePreferences().compactAtByWindow[String(windowTokens)];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
};

export const writeCompactAtOverride = (windowTokens: number, tokens: number | null): void => {
  const current = { ...readPreferences().compactAtByWindow };
  const key = String(windowTokens);
  if (tokens === null) {
    delete current[key];
  } else {
    current[key] = Math.round(tokens);
  }
  writePreference("compactAtByWindow", current);
};

export interface SubmitKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}

export const isSubmitKey = (behavior: EnterBehavior, event: SubmitKeyEvent): boolean => {
  if (event.key !== "Enter" || event.shiftKey) return false;
  return behavior === "enter" || event.metaKey || event.ctrlKey;
};
