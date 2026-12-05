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

const DraftImage = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.optionalKey(Schema.String),
  sizeBytes: Schema.optionalKey(Schema.Number),
  at: Schema.Number,
});
export type DraftImage = typeof DraftImage.Type;

const DraftEntry = Schema.Struct({
  key: Schema.String,
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(DraftImage)),
});
type DraftEntry = typeof DraftEntry.Type;

export interface SavedDraft {
  readonly text: string;
  readonly images: ReadonlyArray<DraftImage>;
}

export const EMPTY_DRAFT: SavedDraft = { text: "", images: [] };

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

const decodeEntries = Schema.decodeUnknownOption(Schema.Array(DraftEntry));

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
    const decoded = decodeEntries(JSON.parse(raw));
    return Option.isSome(decoded) ? decoded.value.slice(-COMPOSER_DRAFT_LIMIT) : [];
  } catch {
    return [];
  }
};

const toEntry = (key: string, draft: SavedDraft): DraftEntry => {
  const text = draft.text.slice(0, COMPOSER_DRAFT_MAX_CHARS);
  const images = draft.images.filter((image) => image.at <= text.length);

  return images.length === 0 ? { key, text } : { key, text, images };
};

export const upsertDraftEntry = (
  entries: ReadonlyArray<DraftEntry>,
  key: string,
  draft: SavedDraft,
): ReadonlyArray<DraftEntry> => {
  const rest = entries.filter((entry) => entry.key !== key);
  if (draft.text.trim().length === 0 && draft.images.length === 0) {
    return rest.length === entries.length ? entries : rest;
  }
  const next = [...rest, toEntry(key, draft)];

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
  storage: DraftStorage | null = browserStorage(),
): SavedDraft | null => {
  if (storage === null) return null;
  const entry = readEntries(storage).find((candidate) => candidate.key === key);
  if (entry === undefined) return null;

  return { text: entry.text, images: entry.images ?? [] };
};

const listDraftImageIds = (storage: DraftStorage | null): ReadonlySet<string> => {
  if (storage === null) return new Set();
  const entries = readEntries(storage);

  return new Set(entries.flatMap((entry) => (entry.images ?? []).map((image) => image.id)));
};

export const deleteUnsavedImages = (
  ids: Iterable<string>,
  remove: (id: string) => Promise<void>,
  storage: DraftStorage | null = browserStorage(),
): void => {
  const saved = listDraftImageIds(storage);
  for (const id of ids) {
    if (!saved.has(id)) remove(id).catch(() => undefined);
  }
};

export const saveComposerDraft = (
  key: string,
  draft: SavedDraft,
  storage: DraftStorage | null = browserStorage(),
): boolean => {
  if (storage === null) return false;
  const entries = readEntries(storage);
  const next = upsertDraftEntry(entries, key, draft);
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
  storage: DraftStorage | null = browserStorage(),
): void => {
  saveComposerDraft(key, EMPTY_DRAFT, storage);
};

export const discardComposerDrafts = (
  keys: ReadonlyArray<string>,
  remove: (id: string) => Promise<void>,
  storage: DraftStorage | null = browserStorage(),
): void => {
  const images = keys.flatMap((key) => readComposerDraft(key, storage)?.images ?? []);
  for (const key of keys) deleteComposerDraft(key, storage);
  deleteUnsavedImages(
    images.map((image) => image.id),
    remove,
    storage,
  );
};

export const createDraftAutosave = ({
  key,
  storage = browserStorage(),
  page = typeof window === "undefined" ? null : window,
}: {
  readonly key: string;
  readonly storage?: DraftStorage | null;
  readonly page?: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null;
}) => {
  let pending: SavedDraft | null = null;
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
    queue: (draft: SavedDraft) => {
      pending = draft;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    dispose: () => {
      page?.removeEventListener("pagehide", flush);
      flush();
    },
  };
};
