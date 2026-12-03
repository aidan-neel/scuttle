import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const COMPOSER_DRAFTS_KEY = "scuttle.composerDrafts.v1";
export const COMPOSER_DRAFT_LIMIT = 80;
export const COMPOSER_DRAFT_MAX_CHARS = 50_000;
const DRAFT_SAVE_DELAY_MS = 300;

export interface DraftStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

const DraftEntry = Schema.Struct({ key: Schema.String, text: Schema.String });
export type DraftEntry = typeof DraftEntry.Type;

const decodeEntries = Schema.decodeUnknownOption(Schema.Array(DraftEntry));

const defaultStorage = (): DraftStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export const parseComposerDrafts = (raw: string | null): ReadonlyArray<DraftEntry> => {
  if (raw === null) return [];
  try {
    const decoded = decodeEntries(JSON.parse(raw));
    return Option.isSome(decoded) ? decoded.value.slice(-COMPOSER_DRAFT_LIMIT) : [];
  } catch {
    return [];
  }
};

export const upsertDraftEntry = (
  entries: ReadonlyArray<DraftEntry>,
  key: string,
  text: string,
): ReadonlyArray<DraftEntry> => {
  const rest = entries.filter((entry) => entry.key !== key);
  if (text.trim().length === 0) return rest.length === entries.length ? entries : rest;
  const next = [...rest, { key, text: text.slice(0, COMPOSER_DRAFT_MAX_CHARS) }];
  return next.slice(-COMPOSER_DRAFT_LIMIT);
};

const readEntries = (storage: DraftStorage): ReadonlyArray<DraftEntry> => {
  try {
    return parseComposerDrafts(storage.getItem(COMPOSER_DRAFTS_KEY));
  } catch {
    return [];
  }
};

export const readComposerDraft = (
  key: string,
  storage: DraftStorage | null = defaultStorage(),
): string | null => {
  if (storage === null) return null;
  return readEntries(storage).find((entry) => entry.key === key)?.text ?? null;
};

export const saveComposerDraft = (
  key: string,
  text: string,
  storage: DraftStorage | null = defaultStorage(),
): boolean => {
  if (storage === null) return false;
  const entries = readEntries(storage);
  const next = upsertDraftEntry(entries, key, text);
  if (next === entries) return true;
  try {
    storage.setItem(COMPOSER_DRAFTS_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
};

export const deleteComposerDraft = (
  key: string,
  storage: DraftStorage | null = defaultStorage(),
): void => {
  saveComposerDraft(key, "", storage);
};

export const createDraftAutosave = ({
  key,
  storage = defaultStorage(),
  page = typeof window === "undefined" ? null : window,
}: {
  readonly key: string;
  readonly storage?: DraftStorage | null;
  readonly page?: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null;
}) => {
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending === null) return;
    saveComposerDraft(key, pending, storage);
    pending = null;
  };
  page?.addEventListener("pagehide", flush);
  return {
    queue: (text: string) => {
      pending = text;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    dispose: () => {
      page?.removeEventListener("pagehide", flush);
      flush();
    },
  };
};
