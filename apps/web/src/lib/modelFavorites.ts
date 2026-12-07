import { useSyncExternalStore } from "react";

const FAVORITES_KEY = "scuttle.favoriteModels.v1";
const CHANGE_EVENT = "scuttle:favorites-changed";

interface FavoriteSnapshot {
  readonly raw: string | null;
  readonly list: ReadonlyArray<string>;
  readonly set: ReadonlySet<string>;
}

const EMPTY_SNAPSHOT: FavoriteSnapshot = {
  raw: null,
  list: [],
  set: new Set(),
};

let cache: FavoriteSnapshot = EMPTY_SNAPSHOT;
let unsavedRaw: string | null = null;

export const modelFavoriteKey = (providerId: string, slug: string): string =>
  `${providerId}::${slug}`;

const readRaw = (): string | null => {
  if (unsavedRaw !== null) return unsavedRaw;
  try {
    return localStorage.getItem(FAVORITES_KEY);
  } catch {
    return null;
  }
};

const parseFavorites = (raw: string | null): ReadonlyArray<string> => {
  if (!raw) return EMPTY_SNAPSHOT.list;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_SNAPSHOT.list;
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return EMPTY_SNAPSHOT.list;
  }
};

const readFavoriteSnapshot = (): FavoriteSnapshot => {
  const raw = readRaw();
  if (raw !== cache.raw) {
    const list = parseFavorites(raw);
    cache = { raw, list, set: new Set(list) };
  }
  return cache;
};

export const readFavoriteModels = (): ReadonlyArray<string> => readFavoriteSnapshot().list;

export const writeFavoriteModels = (favorites: ReadonlyArray<string>): void => {
  const raw = JSON.stringify(favorites);
  try {
    localStorage.setItem(FAVORITES_KEY, raw);
    unsavedRaw = null;
  } catch {
    unsavedRaw = raw;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

const toggleFavoriteModel = (key: string): void => {
  const snapshot = readFavoriteSnapshot();
  const next = snapshot.set.has(key)
    ? snapshot.list.filter((item) => item !== key)
    : [key, ...snapshot.list];
  writeFavoriteModels(next);
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export function useFavoriteModels() {
  const snapshot = useSyncExternalStore(subscribe, readFavoriteSnapshot, () => EMPTY_SNAPSHOT);

  return {
    favorites: snapshot.list,
    favoriteSet: snapshot.set,
    isFavorite: (key: string) => snapshot.set.has(key),
    toggle: toggleFavoriteModel,
  };
}
