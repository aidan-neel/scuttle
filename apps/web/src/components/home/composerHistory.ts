export const COMPOSER_HISTORY_KEY = "scuttle.composerHistory.v1";
export const COMPOSER_HISTORY_LIMIT = 100;

export interface HistoryStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

export type HistoryBrowse<Stash> =
  | { readonly kind: "idle" }
  | {
      readonly kind: "browsing";
      readonly entries: ReadonlyArray<string>;
      readonly index: number;
      readonly stash: Stash;
    };

export type HistoryStep<Stash> =
  | {
      readonly kind: "recall";
      readonly browse: HistoryBrowse<Stash>;
      readonly text: string;
      readonly caret: "start" | "end";
    }
  | { readonly kind: "restore"; readonly browse: HistoryBrowse<Stash>; readonly stash: Stash };

export const IDLE_HISTORY = { kind: "idle" } as const satisfies HistoryBrowse<never>;

const defaultStorage = (): HistoryStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export const parseComposerHistory = (raw: string | null): ReadonlyArray<string> => {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .slice(-COMPOSER_HISTORY_LIMIT);
  } catch {
    return [];
  }
};

export const appendHistoryEntry = (
  entries: ReadonlyArray<string>,
  prompt: string,
): ReadonlyArray<string> => {
  if (prompt.trim().length === 0 || entries.at(-1) === prompt) return entries;
  return [...entries, prompt].slice(-COMPOSER_HISTORY_LIMIT);
};

export const readComposerHistory = (
  storage: HistoryStorage | null = defaultStorage(),
): ReadonlyArray<string> => {
  if (storage === null) return [];
  try {
    return parseComposerHistory(storage.getItem(COMPOSER_HISTORY_KEY));
  } catch {
    return [];
  }
};

export const recordHistoryPrompt = (
  prompt: string,
  storage: HistoryStorage | null = defaultStorage(),
): ReadonlyArray<string> => {
  const current = readComposerHistory(storage);
  const next = appendHistoryEntry(current, prompt);
  if (next === current || storage === null) return next;
  try {
    storage.setItem(COMPOSER_HISTORY_KEY, JSON.stringify(next));
  } catch {
    return next;
  }
  return next;
};

const recallAt = <Stash>(
  entries: ReadonlyArray<string>,
  index: number,
  stash: Stash,
  caret: "start" | "end",
): HistoryStep<Stash> | null => {
  const text = entries[index];
  if (text === undefined) return null;
  return { kind: "recall", browse: { kind: "browsing", entries, index, stash }, text, caret };
};

export const stepHistoryUp = <Stash>(
  browse: HistoryBrowse<Stash>,
  entries: ReadonlyArray<string>,
  stash: Stash,
): HistoryStep<Stash> | null => {
  if (browse.kind === "idle") {
    const text = entries.at(-1);
    return text === undefined
      ? null
      : recallAt(entries, entries.length - 1, stash, text.includes("\n") ? "start" : "end");
  }
  const index = browse.index - 1;
  const text = browse.entries[index];
  if (text === undefined) return null;
  return recallAt(browse.entries, index, browse.stash, text.includes("\n") ? "start" : "end");
};

export const stepHistoryDown = <Stash>(browse: HistoryBrowse<Stash>): HistoryStep<Stash> | null => {
  if (browse.kind === "idle") return null;
  const index = browse.index + 1;
  if (index >= browse.entries.length) {
    return { kind: "restore", browse: IDLE_HISTORY, stash: browse.stash };
  }
  return recallAt(browse.entries, index, browse.stash, "end");
};

export const reconcileHistoryBrowse = <Stash>(
  browse: HistoryBrowse<Stash>,
  text: string,
): HistoryBrowse<Stash> =>
  browse.kind === "browsing" && browse.entries[browse.index] !== text ? IDLE_HISTORY : browse;
