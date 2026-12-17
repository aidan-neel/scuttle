import { ServerFetchError } from "@scuttle/client-runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  browserStorage,
  deleteComposerDraft,
  type DraftStorage,
  listDraftImageIds,
  readComposerDraft,
} from "./composerDrafts.ts";

export const PENDING_IMAGE_DISCARDS_KEY = "scuttle.pendingImageDiscards.v1";
export const PENDING_IMAGE_DISCARD_LIMIT = 200;

type RemoveAttachment = (id: string) => Promise<void>;

const decodePending = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const undoable = new Set<string>();

const readPending = (storage: DraftStorage): ReadonlyArray<string> => {
  try {
    const raw = storage.getItem(PENDING_IMAGE_DISCARDS_KEY);
    const decoded = raw === null ? Option.none() : decodePending(JSON.parse(raw));

    return Option.isSome(decoded) ? decoded.value : [];
  } catch {
    return [];
  }
};

const updatePending = (
  ids: ReadonlyArray<string>,
  storage: DraftStorage | null,
  update: (pending: ReadonlyArray<string>, ids: ReadonlySet<string>) => ReadonlyArray<string>,
): void => {
  if (storage === null || ids.length === 0) return;
  const pending = readPending(storage);
  const next = update(pending, new Set(ids));
  if (next.length === pending.length && next.every((id, index) => id === pending[index])) return;
  try {
    storage.setItem(PENDING_IMAGE_DISCARDS_KEY, JSON.stringify(next));
  } catch {
    // A full or blocked storage only loses the retry; the delete in this session still goes out.
  }
};

const enqueue = (ids: ReadonlyArray<string>, storage: DraftStorage | null) =>
  updatePending(ids, storage, (pending, added) =>
    [...pending.filter((id) => !added.has(id)), ...added].slice(-PENDING_IMAGE_DISCARD_LIMIT),
  );

const dequeue = (ids: ReadonlyArray<string>, storage: DraftStorage | null) =>
  updatePending(ids, storage, (pending, removed) => pending.filter((id) => !removed.has(id)));

const isAnswered = (error: unknown) =>
  error instanceof ServerFetchError && error.status !== undefined && error.status < 500;

// Queued as soon as a chip leaves the composer, so a quit before the delete lands is retried next launch.
export const queueUndoableImageDiscards = (
  ids: ReadonlyArray<string>,
  storage: DraftStorage | null = browserStorage(),
): void => {
  for (const id of ids) undoable.add(id);
  enqueue(ids, storage);
};

export const cancelImageDiscards = (
  ids: ReadonlyArray<string>,
  storage: DraftStorage | null = browserStorage(),
): void => {
  for (const id of ids) undoable.delete(id);
  dequeue(ids, storage);
};

export const deleteUnsavedImages = (
  ids: Iterable<string>,
  remove: RemoveAttachment,
  drafts: DraftStorage | null = browserStorage(),
  retry = true,
): void => {
  const all = [...ids];
  if (all.length === 0) return;
  const saved = listDraftImageIds(drafts);
  const storage = retry ? drafts : null;
  const doomed = all.filter((id) => !saved.has(id));
  if (retry) for (const id of all) undoable.delete(id);
  dequeue(
    all.filter((id) => saved.has(id)),
    storage,
  );
  enqueue(doomed, storage);
  for (const id of doomed) {
    remove(id).then(
      () => dequeue([id], storage),
      (error: unknown) => {
        if (isAnswered(error)) dequeue([id], storage);
      },
    );
  }
};

export const drainImageDiscards = (
  remove: RemoveAttachment,
  storage: DraftStorage | null = browserStorage(),
): void => {
  if (storage === null) return;
  const settled = readPending(storage).filter((id) => !undoable.has(id));
  deleteUnsavedImages(settled, remove, storage);
};

export const discardComposerDrafts = (
  keys: ReadonlyArray<string>,
  remove: RemoveAttachment,
  storage: DraftStorage | null = browserStorage(),
  retry = true,
): void => {
  const imageIds = keys.flatMap((key) => {
    const draft = readComposerDraft(key, storage);
    if (draft === null) return [];
    return [
      ...draft.images.map((image) => image.id),
      ...draft.embeds.flatMap(({ embed }) =>
        embed.kind === "lens" && embed.attachment.id !== undefined ? [embed.attachment.id] : [],
      ),
    ];
  });
  for (const key of keys) deleteComposerDraft(key, storage);
  deleteUnsavedImages(imageIds, remove, storage, retry);
};
