import { DitherChoice } from "@/components/backdrop/patterns";
import { RuntimeMode } from "@scuttle/contracts";
import { DEFAULT_LENS_SHORTCUT } from "@scuttle/shared/lens";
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

export const BackdropStyle = Schema.Literals(["dither", "glyph"]);
export type BackdropStyle = typeof BackdropStyle.Type;

const StoredPreferences = Schema.Struct({
  enterBehavior: Schema.optionalKey(EnterBehavior),
  activeTurnDispatch: Schema.optionalKey(ActiveTurnDispatch),
  microphone: Schema.optionalKey(Schema.NullOr(MicrophoneChoice)),
  ditherBackground: Schema.optionalKey(Schema.Boolean),
  ditherPattern: Schema.optionalKey(DitherChoice),
  backdropStyle: Schema.optionalKey(BackdropStyle),
  theme: Schema.optionalKey(ThemeId),
  sansFont: Schema.optionalKey(SansFontId),
  displayFont: Schema.optionalKey(DisplayFontId),
  monoFont: Schema.optionalKey(MonoFontId),
  compactAtByWindow: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
  notifyOnTurnComplete: Schema.optionalKey(Schema.Boolean),
  notifyOnlyWhenUnfocused: Schema.optionalKey(Schema.Boolean),
  newThreadRuntimeMode: Schema.optionalKey(RuntimeMode),
  lensEnabled: Schema.optionalKey(Schema.Boolean),
  lensShortcutChord: Schema.optionalKey(Schema.String),
  lensShortcutSetSinceMove: Schema.optionalKey(Schema.Boolean),
});

type StoredPreferences = typeof StoredPreferences.Type;
type Preferences = Required<Omit<StoredPreferences, "lensShortcutSetSinceMove">>;

const DEFAULTS: Preferences = {
  enterBehavior: "enter",
  activeTurnDispatch: "steer",
  microphone: null,
  ditherBackground: true,
  backdropStyle: "dither",
  ditherPattern: "random",
  theme: DEFAULT_THEME_ID,
  sansFont: DEFAULT_SANS_FONT,
  displayFont: DEFAULT_DISPLAY_FONT,
  monoFont: DEFAULT_MONO_FONT,
  compactAtByWindow: {},
  notifyOnTurnComplete: true,
  notifyOnlyWhenUnfocused: true,
  newThreadRuntimeMode: "full-access",
  lensEnabled: true,
  lensShortcutChord: DEFAULT_LENS_SHORTCUT,
};

const PREVIOUS_DEFAULT_LENS_SHORTCUT = "mod+space";

// Reset saves the default as a value, so a saved Ctrl+Space may never have been picked on purpose.
// One saved before the default moved is dropped; one saved since carries the marker and stays.
const movePreviousLensDefault = (stored: StoredPreferences): StoredPreferences => {
  const { lensShortcutChord, ...rest } = stored;
  const isPreviousDefault =
    lensShortcutChord === PREVIOUS_DEFAULT_LENS_SHORTCUT &&
    stored.lensShortcutSetSinceMove !== true;
  return isPreviousDefault ? rest : stored;
};

const decodeStored = Schema.decodeUnknownOption(StoredPreferences);

const parseStored = (raw: string | null): StoredPreferences => {
  if (raw === null) return {};
  try {
    const stored = decodeStored(JSON.parse(raw));
    return Option.isSome(stored) ? movePreviousLensDefault(stored.value) : {};
  } catch {
    return {};
  }
};

let cache: {
  readonly raw: string | null;
  readonly stored: StoredPreferences;
  readonly value: Preferences;
} = { raw: null, stored: {}, value: DEFAULTS };

const readRaw = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

const readCache = () => {
  const raw = readRaw();
  if (raw !== cache.raw) {
    const stored = parseStored(raw);
    cache = { raw, stored, value: { ...DEFAULTS, ...stored } };
  }
  return cache;
};

export const readPreferences = (): Preferences => readCache().value;

const FONT_KEYS: ReadonlyArray<string> = ["sansFont", "displayFont", "monoFont"];

export const writePreferences = (patch: Partial<Preferences>): void => {
  const changed = Object.keys(patch);
  if (changed.length === 0) return;

  const stored: StoredPreferences = {
    ...readCache().stored,
    ...patch,
    ...(patch.lensShortcutChord === undefined ? {} : { lensShortcutSetSinceMove: true }),
  };
  const next = { ...DEFAULTS, ...stored };
  if (changed.includes("theme")) {
    applyTheme(next.theme);
  }
  if (changed.some((key) => FONT_KEYS.includes(key))) {
    applyFonts(next);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

export const writePreference = <Key extends keyof Preferences>(
  key: Key,
  value: Preferences[Key],
): void => {
  const patch: Partial<Preferences> = {};
  patch[key] = value;
  writePreferences(patch);
};

export const initTheme = (): void => {
  const prefs = readPreferences();
  applyTheme(prefs.theme);
  applyFonts(prefs);
};

const subscribe = (onChange: () => void) => {
  const handleStorage = () => {
    initTheme();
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

export const useBackdropStyle = (): BackdropStyle => usePreferences().backdropStyle;

export const useTheme = (): ThemeDefinition => getTheme(usePreferences().theme);

export const readCompactAtOverride = (windowTokens: number): number | null => {
  const value = readPreferences().compactAtByWindow[String(windowTokens)];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
};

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

interface SubmitKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}

export const isSubmitKey = (behavior: EnterBehavior, event: SubmitKeyEvent): boolean => {
  if (event.key !== "Enter" || event.shiftKey) return false;
  return behavior === "enter" || event.metaKey || event.ctrlKey;
};
