import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  DraftEmbed,
  DraftImage,
  fitDraftEmbeds,
  sameDraftChips,
  sameDraftOffsets,
} from "./composerDraftEmbeds.ts";

export type { DraftEmbed, DraftImage } from "./composerDraftEmbeds.ts";

export const COMPOSER_DRAFTS_KEY = "scuttle.composerDrafts.v1";
export const COMPOSER_DRAFT_LIMIT = 80;
export const COMPOSER_DRAFT_MAX_CHARS = 50_000;
const DRAFT_SAVE_DELAY_MS = 300;

export interface DraftStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

const DraftEntry = Schema.Struct({
  key: Schema.String,
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(DraftImage)),
  embeds: Schema.optionalKey(Schema.Array(DraftEmbed)),
});
type DraftEntry = typeof DraftEntry.Type;

export interface SavedDraft {
  readonly text: string;
  readonly images: ReadonlyArray<DraftImage>;
  readonly embeds: ReadonlyArray<DraftEmbed>;
}

export const EMPTY_DRAFT: SavedDraft = { text: "", images: [], embeds: [] };

export const sameDraft = (a: SavedDraft, b: SavedDraft): boolean =>
  a.text === b.text && sameDraftChips(a, b) && sameDraftOffsets(a, b);

export const threadDraftKey = (threadId: string) => `thread:${threadId}`;
export const agentDraftKey = (agentId: string) => `agent:${agentId}`;

interface ProjectOwned {
  readonly id: string;
  readonly projectId: string;
}

export const projectDraftKeys = (
  projectId: string,
  owners: {
    readonly threads: ReadonlyArray<ProjectOwned>;
    readonly agents: ReadonlyArray<ProjectOwned>;
  },
): ReadonlyArray<string> => {
  const inProject = (owner: ProjectOwned) => owner.projectId === projectId;

  return [
    ...owners.threads.filter(inProject).map((thread) => threadDraftKey(thread.id)),
    ...owners.agents.filter(inProject).map((agent) => agentDraftKey(agent.id)),
  ];
};

const decodeEntry = Schema.decodeUnknownOption(DraftEntry);

export const browserStorage = (): DraftStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export const parseComposerDrafts = (raw: string | null): ReadonlyArray<DraftEntry> => {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries = parsed.flatMap((entry: unknown) => Option.toArray(decodeEntry(entry)));

    return entries.slice(-COMPOSER_DRAFT_LIMIT);
  } catch {
    return [];
  }
};

const toEntry = (key: string, draft: SavedDraft): DraftEntry => {
  const text = draft.text.slice(0, COMPOSER_DRAFT_MAX_CHARS);
  const images = draft.images.filter((image) => image.at <= text.length);
  const embeds = fitDraftEmbeds(draft.embeds, text.length);

  return {
    key,
    text,
    ...(images.length === 0 ? {} : { images }),
    ...(embeds.length === 0 ? {} : { embeds }),
  };
};

const isEmptyDraft = (draft: SavedDraft) =>
  draft.text.trim().length === 0 && draft.images.length === 0 && draft.embeds.length === 0;

export const upsertDraftEntry = (
  entries: ReadonlyArray<DraftEntry>,
  key: string,
  draft: SavedDraft,
): ReadonlyArray<DraftEntry> => {
  const rest = entries.filter((entry) => entry.key !== key);
  if (isEmptyDraft(draft)) return rest.length === entries.length ? entries : rest;
  const next = [...rest, toEntry(key, draft)];

  return next.slice(-COMPOSER_DRAFT_LIMIT);
};

// Chips past the storage budget stay whole for this session as long as storage still holds what was written.
interface SessionDraft {
  readonly draft: SavedDraft;
  readonly stored: string | null;
}

const sessionDrafts = new WeakMap<DraftStorage, Map<string, SessionDraft>>();

const sessionDraftsOf = (storage: DraftStorage): Map<string, SessionDraft> => {
  const existing = sessionDrafts.get(storage);
  if (existing !== undefined) return existing;
  const created = new Map<string, SessionDraft>();
  sessionDrafts.set(storage, created);

  return created;
};

const storedForm = (entry: DraftEntry | undefined): string | null => {
  if (entry === undefined) return null;
  const decoded = decodeEntry(entry);

  return Option.isSome(decoded) ? JSON.stringify(decoded.value) : null;
};

interface DecodedDrafts {
  readonly raw: string | null;
  readonly entries: ReadonlyArray<DraftEntry>;
}

// Typing saves one draft at a time, so the other drafts stay decoded and serialized between saves.
const decodedDrafts = new WeakMap<DraftStorage, DecodedDrafts>();
const entryJson = new WeakMap<DraftEntry, string>();

const serializeEntry = (entry: DraftEntry): string => {
  const known = entryJson.get(entry);
  if (known !== undefined) return known;
  const json = JSON.stringify(entry);
  entryJson.set(entry, json);

  return json;
};

const readEntries = (storage: DraftStorage): ReadonlyArray<DraftEntry> => {
  let raw: string | null;
  try {
    raw = storage.getItem(COMPOSER_DRAFTS_KEY);
  } catch {
    return [];
  }
  const cached = decodedDrafts.get(storage);
  if (cached !== undefined && cached.raw === raw) return cached.entries;
  const entries = parseComposerDrafts(raw);
  decodedDrafts.set(storage, { raw, entries });

  return entries;
};

export const readComposerDraft = (
  key: string,
  storage: DraftStorage | null = browserStorage(),
): SavedDraft | null => {
  if (storage === null) return null;
  const entry = readEntries(storage).find((candidate) => candidate.key === key);
  const kept = sessionDraftsOf(storage).get(key);
  if (kept !== undefined && kept.stored === storedForm(entry)) {
    return kept.draft;
  }
  if (entry === undefined) return null;

  return { text: entry.text, images: entry.images ?? [], embeds: entry.embeds ?? [] };
};

export const listDraftImageIds = (storage: DraftStorage | null): ReadonlySet<string> => {
  if (storage === null) return new Set();
  const entries = readEntries(storage);

  return new Set(
    entries.flatMap((entry) => [
      ...(entry.images ?? []).map((image) => image.id),
      ...(entry.embeds ?? []).flatMap(({ embed }) =>
        embed.kind === "lens" && embed.attachment.id !== undefined ? [embed.attachment.id] : [],
      ),
    ]),
  );
};

const writeEntries = (storage: DraftStorage, entries: ReadonlyArray<DraftEntry>): boolean => {
  const raw = `[${entries.map(serializeEntry).join(",")}]`;
  try {
    storage.setItem(COMPOSER_DRAFTS_KEY, raw);
  } catch {
    return false;
  }
  decodedDrafts.set(storage, { raw, entries });

  return true;
};

const persistEntries = (
  storage: DraftStorage,
  key: string,
  next: ReadonlyArray<DraftEntry>,
): { readonly saved: boolean; readonly entry: DraftEntry | undefined } => {
  // Each failed write copies every draft and throws synchronously, so a full storage sheds the
  // older half of what is left per attempt: a handful of tries, not one per stored draft.
  for (let kept = next; kept.length > 0; kept = kept.slice(Math.ceil(kept.length / 2))) {
    if (writeEntries(storage, kept)) return { saved: true, entry: kept.find((e) => e.key === key) };
  }
  const entry = next.find((candidate) => candidate.key === key);
  if (entry?.embeds !== undefined) {
    const { embeds: _dropped, ...withoutEmbeds } = entry;
    if (writeEntries(storage, [withoutEmbeds])) return { saved: true, entry: withoutEmbeds };
  }
  writeEntries(
    storage,
    next.filter((candidate) => candidate.key !== key),
  );

  return { saved: false, entry: undefined };
};

export const saveComposerDraft = (
  key: string,
  draft: SavedDraft,
  storage: DraftStorage | null = browserStorage(),
): boolean => {
  if (storage === null) return false;
  const session = sessionDraftsOf(storage);
  const entries = readEntries(storage);
  const next = upsertDraftEntry(entries, key, draft);
  if (next === entries) {
    session.delete(key);
    return true;
  }
  const { saved, entry } = persistEntries(storage, key, next);
  if (isEmptyDraft(draft)) session.delete(key);
  else session.set(key, { draft, stored: storedForm(entry) });

  return saved;
};

export const deleteComposerDraft = (
  key: string,
  storage: DraftStorage | null = browserStorage(),
): void => {
  saveComposerDraft(key, EMPTY_DRAFT, storage);
};

export const adoptComposerDraft = (
  key: string,
  fromKey: string,
  storage: DraftStorage | null = browserStorage(),
): SavedDraft | null => {
  if (storage === null) return null;
  const own = readComposerDraft(key, storage);
  if (own !== null) return own;
  const inherited = readComposerDraft(fromKey, storage);
  if (inherited === null) return null;
  const entries = readEntries(storage);
  const renamed = entries.map((entry) => (entry.key === fromKey ? { ...entry, key } : entry));
  const session = sessionDraftsOf(storage);
  const { saved, entry } = persistEntries(storage, key, renamed);
  session.delete(fromKey);
  if (saved) session.set(key, { draft: inherited, stored: storedForm(entry) });

  return inherited;
};

type QuitSignal = (listener: () => void) => () => void;

export const createDraftAutosave = ({
  key,
  storage = browserStorage(),
  page = typeof window === "undefined" ? null : window,
  document: doc = typeof document === "undefined" ? null : document,
  onQuit,
}: {
  readonly key: string;
  readonly storage?: DraftStorage | null;
  readonly page?: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null;
  readonly document?:
    | (Pick<EventTarget, "addEventListener" | "removeEventListener"> & {
        readonly visibilityState: string;
      })
    | null;
  readonly onQuit?: QuitSignal | undefined;
}) => {
  let pending: SavedDraft | (() => SavedDraft | null) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (pending === null) return;
    const draft = typeof pending === "function" ? pending() : pending;
    pending = null;
    if (draft !== null) saveComposerDraft(key, draft, storage);
  };
  const flushWhenHidden = () => {
    if (doc?.visibilityState === "hidden") flush();
  };

  page?.addEventListener("pagehide", flush);
  doc?.addEventListener("visibilitychange", flushWhenHidden);
  const stopQuitListener = onQuit?.(flush);

  return {
    queue: (draft: SavedDraft) => {
      pending = draft;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    /** Serializes at flush time, so typing never builds a draft it may replace in a moment. */
    queueLazy: (read: () => SavedDraft | null) => {
      pending = read;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    saveNow: (draft: SavedDraft) => {
      pending = draft;
      flush();
    },
    dispose: () => {
      page?.removeEventListener("pagehide", flush);
      doc?.removeEventListener("visibilitychange", flushWhenHidden);
      stopQuitListener?.();
      flush();
    },
  };
};
