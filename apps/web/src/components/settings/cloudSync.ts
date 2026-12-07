import type { ScuttleCloudApi } from "@scuttle/client-runtime";
import type { SyncedSettings, SyncSettingsResult } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DisplayFontId, MonoFontId, SansFontId } from "@/lib/fonts.ts";
import { readFavoriteModels, writeFavoriteModels } from "@/lib/modelFavorites.ts";
import { ThemeId } from "@/lib/themes.ts";
import {
  ActiveTurnDispatch,
  EnterBehavior,
  readPreferences,
  writePreferences,
} from "./preferences.ts";

const SYNC_STORAGE_KEY = "scuttle.cloudSync.v1";
const MAX_FAVORITES = 200;
const MAX_FAVORITE_LENGTH = 200;

const PulledPreferences = Schema.Struct({
  theme: Schema.optionalKey(ThemeId),
  sansFont: Schema.optionalKey(SansFontId),
  displayFont: Schema.optionalKey(DisplayFontId),
  monoFont: Schema.optionalKey(MonoFontId),
  ditherBackground: Schema.optionalKey(Schema.Boolean),
  enterBehavior: Schema.optionalKey(EnterBehavior),
  activeTurnDispatch: Schema.optionalKey(ActiveTurnDispatch),
  notifyOnTurnComplete: Schema.optionalKey(Schema.Boolean),
  notifyOnlyWhenUnfocused: Schema.optionalKey(Schema.Boolean),
});
type PulledPreferences = typeof PulledPreferences.Type;

export type SyncedPreferences = Required<PulledPreferences>;

const decodePulledPreferences = Schema.decodeUnknownOption(PulledPreferences);
const decodeStringList = Schema.decodeUnknownOption(Schema.Array(Schema.String));

const clampFavorites = (favorites: ReadonlyArray<string>): ReadonlyArray<string> =>
  favorites
    .filter((key) => key.length > 0 && key.length <= MAX_FAVORITE_LENGTH)
    .slice(0, MAX_FAVORITES);

/** The snapshot that leaves the machine. Keys are listed one by one so a new preference never leaks. */
export const buildSyncedSettings = (
  preferences: SyncedPreferences,
  favoriteModels: ReadonlyArray<string>,
): SyncedSettings => ({
  theme: preferences.theme,
  sansFont: preferences.sansFont,
  displayFont: preferences.displayFont,
  monoFont: preferences.monoFont,
  ditherBackground: preferences.ditherBackground,
  enterBehavior: preferences.enterBehavior,
  activeTurnDispatch: preferences.activeTurnDispatch,
  notifyOnTurnComplete: preferences.notifyOnTurnComplete,
  notifyOnlyWhenUnfocused: preferences.notifyOnlyWhenUnfocused,
  favoriteModels: clampFavorites(favoriteModels),
});

export const readLocalSyncedSettings = (): SyncedSettings =>
  buildSyncedSettings(readPreferences(), readFavoriteModels());

export interface PulledSettings {
  readonly preferences: PulledPreferences;
  readonly favoriteModels: ReadonlyArray<string> | null;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Keeps each pulled value this build understands and drops the rest, one key at a time. */
export const pickPulledSettings = (settings: unknown): PulledSettings => {
  if (!isRecord(settings)) return { preferences: {}, favoriteModels: null };

  const preferences: PulledPreferences = {};
  for (const [key, value] of Object.entries(settings)) {
    const decoded = decodePulledPreferences({ [key]: value });
    if (Option.isSome(decoded)) Object.assign(preferences, decoded.value);
  }

  const favorites = decodeStringList(settings.favoriteModels);

  return {
    preferences,
    favoriteModels: Option.isSome(favorites) ? clampFavorites(favorites.value) : null,
  };
};

export const applyPulledSettings = (settings: unknown): void => {
  const pulled = pickPulledSettings(settings);
  writePreferences(pulled.preferences);
  if (pulled.favoriteModels !== null) writeFavoriteModels(pulled.favoriteModels);
};

export interface SyncScope {
  readonly cloudUrl: string;
  readonly userId: string;
}

const SyncMarker = Schema.Struct({
  cloudUrl: Schema.String,
  userId: Schema.String,
  version: Schema.Number,
});
type SyncMarker = typeof SyncMarker.Type;

const decodeSyncMarker = Schema.decodeUnknownOption(SyncMarker);

export const lastKnownVersionFor = (marker: unknown, scope: SyncScope): number | null => {
  const decoded = decodeSyncMarker(marker);
  if (Option.isNone(decoded)) return null;

  const { cloudUrl, userId, version } = decoded.value;

  return cloudUrl === scope.cloudUrl && userId === scope.userId ? version : null;
};

const readLastKnownVersion = (scope: SyncScope): number | null => {
  try {
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    return raw === null ? null : lastKnownVersionFor(JSON.parse(raw), scope);
  } catch {
    return null;
  }
};

export const forgetLastKnownVersion = (): void => {
  try {
    localStorage.removeItem(SYNC_STORAGE_KEY);
  } catch {
    // Storage is best effort; a stale marker only matches the same cloud and account id.
  }
};

const writeLastKnownVersion = (scope: SyncScope, version: number): void => {
  const marker: SyncMarker = { ...scope, version };
  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(marker));
  } catch {
    // Storage is best effort; without it the next sync sends no known version.
  }
};

export const syncSettingsNow = async (
  api: Pick<ScuttleCloudApi, "syncSettings">,
  scope: SyncScope,
): Promise<SyncSettingsResult> => {
  const local = readLocalSyncedSettings();
  const result = await api.syncSettings({ local, lastKnownVersion: readLastKnownVersion(scope) });
  if (result.action === "pulled") applyPulledSettings(result.snapshot.settings);
  writeLastKnownVersion(scope, result.snapshot.version);

  return result;
};
