import { useSyncExternalStore } from "react";

interface StoredIds {
  readonly raw: string | null;
  readonly list: ReadonlyArray<string>;
  readonly set: ReadonlySet<string>;
}

const EMPTY: StoredIds = { raw: null, list: [], set: new Set() };

const parseIds = (raw: string | null): ReadonlyArray<string> => {
  if (!raw) return EMPTY.list;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY.list;
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return EMPTY.list;
  }
};

/** A list of ids this browser remembers. It stays in memory when storage rejects a write. */
export const createStoredIdList = (storageKey: string, changeEvent: string) => {
  let cache = EMPTY;
  let unsavedRaw: string | null = null;

  const readRaw = (): string | null => {
    if (unsavedRaw !== null) return unsavedRaw;
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  };

  const read = (): StoredIds => {
    const raw = readRaw();
    if (raw !== cache.raw) {
      const list = parseIds(raw);
      cache = { raw, list, set: new Set(list) };
    }
    return cache;
  };

  const write = (ids: ReadonlyArray<string>): void => {
    const raw = JSON.stringify(ids);
    try {
      localStorage.setItem(storageKey, raw);
      unsavedRaw = null;
    } catch {
      unsavedRaw = raw;
    }
    window.dispatchEvent(new Event(changeEvent));
  };

  const toggle = (id: string): void => {
    const { list, set } = read();
    write(set.has(id) ? list.filter((item) => item !== id) : [id, ...list]);
  };

  const subscribe = (onChange: () => void) => {
    window.addEventListener(changeEvent, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(changeEvent, onChange);
      window.removeEventListener("storage", onChange);
    };
  };

  const useIds = (): StoredIds => useSyncExternalStore(subscribe, read, () => EMPTY);

  return { read, write, toggle, useIds };
};
