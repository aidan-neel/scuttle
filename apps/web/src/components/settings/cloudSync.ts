import type { ScuttleCloudApi } from "@scuttle/client-runtime";
import { CloudUserId, type SyncedSettings, type SyncSettingsResult } from "@scuttle/contracts";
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

/** `settings` is what this machine last agreed on with the cloud, so a later edit is detectable. */
const SyncMarker = Schema.Struct({
  cloudUrl: Schema.String,
  userId: Schema.String,
  version: Schema.Number,
  settings: Schema.String,
});

export interface SyncedMark {
  readonly version: number;
  readonly settings: string;
}

const decodeSyncMarker = Schema.decodeUnknownOption(SyncMarker);

export const settingsFingerprint = (settings: SyncedSettings): string => JSON.stringify(settings);

export const syncedMarkFor = (marker: unknown, scope: SyncScope): SyncedMark | null => {
  const decoded = decodeSyncMarker(marker);
  if (Option.isNone(decoded)) return null;

  const { cloudUrl, userId, version, settings } = decoded.value;

  return cloudUrl === scope.cloudUrl && userId === scope.userId ? { version, settings } : null;
};

const readSyncedMark = (scope: SyncScope): SyncedMark | null => {
  try {
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    return raw === null ? null : syncedMarkFor(JSON.parse(raw), scope);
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

const writeSyncedMark = (scope: SyncScope, mark: SyncedMark): void => {
  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify({ ...scope, ...mark }));
  } catch {
    // Storage is best effort; without it the next sync sends no known version.
  }
};

/** True when this machine never synced with this account, or its settings changed since. */
export const hasUnsyncedSettings = (scope: SyncScope): boolean =>
  readSyncedMark(scope)?.settings !== settingsFingerprint(readLocalSyncedSettings());

export interface SyncOutcome {
  readonly result: SyncSettingsResult;
  readonly applied: boolean;
}

/**
 * A local edit since the last sync wins over a newer cloud snapshot, and so does one made while
 * the request was in flight. A reply for an account that is no longer current is dropped.
 */
export const syncSettingsNow = async (
  api: Pick<ScuttleCloudApi, "syncSettings">,
  scope: SyncScope,
  isCurrent: () => boolean,
): Promise<SyncOutcome> => {
  const sent = readLocalSyncedSettings();
  const mark = readSyncedMark(scope);
  const result = await api.syncSettings({
    accountId: CloudUserId.make(scope.userId),
    local: sent,
    lastKnownVersion: mark?.version ?? null,
    localEdited: mark !== null && mark.settings !== settingsFingerprint(sent),
  });
  if (!isCurrent()) return { result, applied: false };

  const editedMeanwhile =
    settingsFingerprint(readLocalSyncedSettings()) !== settingsFingerprint(sent);
  const applied = result.action === "pulled" && !editedMeanwhile;
  if (applied) applyPulledSettings(result.snapshot.settings);
  const agreed = applied ? readLocalSyncedSettings() : sent;
  writeSyncedMark(scope, {
    version: result.snapshot.version,
    settings: settingsFingerprint(agreed),
  });

  return { result, applied };
};
