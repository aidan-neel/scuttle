import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { useSyncExternalStore } from "react";
import type { InboxItem } from "./inboxModel.ts";

const STORAGE_KEY = "scuttle.inbox.hidden";
const CHANGE_EVENT = "scuttle-inbox-hidden";
const MAX_ENTRIES = 300;

export const SNOOZE_MS = 60 * 60 * 1000;

const HiddenEntry = Schema.Struct({
  id: Schema.String,
  stamp: Schema.String,
  /** Null hides the item until it asks something new. */
  until: Schema.NullOr(Schema.Number),
});
type HiddenEntry = typeof HiddenEntry.Type;

const decodeEntries = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HiddenEntry)));

export type HiddenItems = ReadonlyMap<string, HiddenEntry>;

const NONE: HiddenItems = new Map();
let cache: { readonly raw: string | null; readonly items: HiddenItems } = {
  raw: null,
  items: NONE,
};
let unsaved: string | null = null;

const readRaw = (): string | null => {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

const read = (): HiddenItems => {
  const raw = readRaw();
  if (raw === cache.raw) return cache.items;
  const entries = raw === null ? [] : Option.getOrElse(decodeEntries(raw), () => []);
  cache = { raw, items: new Map(entries.map((entry) => [entry.id, entry])) };
  return cache.items;
};

const write = (entries: ReadonlyArray<HiddenEntry>) => {
  const raw = JSON.stringify(entries.slice(-MAX_ENTRIES));
  try {
    localStorage.setItem(STORAGE_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

const subscribe = (listener: () => void) => {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
};

type HideTarget = Pick<InboxItem, "id" | "stamp">;

export const isHidden = (item: HideTarget, hidden: HiddenItems, nowMs: number): boolean => {
  const entry = hidden.get(item.id);
  if (entry === undefined || entry.stamp !== item.stamp) return false;
  return entry.until === null || entry.until > nowMs;
};

export const hideItems = (items: ReadonlyArray<HideTarget>, until: number | null): void => {
  const ids = new Set(items.map((item) => item.id));
  const kept = [...read().values()].filter((entry) => !ids.has(entry.id));
  write([...kept, ...items.map(({ id, stamp }) => ({ id, stamp, until }))]);
};

export const unhideItems = (items: ReadonlyArray<Pick<HideTarget, "id">>): void => {
  const ids = new Set(items.map((item) => item.id));
  write([...read().values()].filter((entry) => !ids.has(entry.id)));
};

export const useHiddenItems = (): HiddenItems => useSyncExternalStore(subscribe, read, () => NONE);
