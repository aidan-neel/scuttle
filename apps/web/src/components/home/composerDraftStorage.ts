import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ComposerSegment, serializeComposerSegments } from "./composerEmbeds.ts";

export const COMPOSER_DRAFT_KEY_PREFIX = "scuttle.composer-draft.v1:";
export const MAX_COMPOSER_DRAFT_CHARS = 1_000_000;

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const StoredComposerDraft = Schema.Struct({ segments: Schema.Array(ComposerSegment) });
const decodeStoredDraft = Schema.decodeUnknownOption(StoredComposerDraft);

export type ComposerDraftWrite = "saved" | "removed" | "too-large" | "failed";

export const composerDraftStorageKey = (draftKey: string): string =>
  `${COMPOSER_DRAFT_KEY_PREFIX}${draftKey}`;

export const defaultDraftStorage = (): DraftStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export const isEmptyComposerDraft = (segments: ReadonlyArray<ComposerSegment>): boolean =>
  serializeComposerSegments(segments) === null;

export const countSnippetEmbeds = (segments: ReadonlyArray<ComposerSegment>): number =>
  segments.filter((segment) => segment.kind === "embed" && segment.embed.kind === "snippet").length;

export const withoutPlanChips = (
  segments: ReadonlyArray<ComposerSegment>,
): ReadonlyArray<ComposerSegment> =>
  segments.filter((segment) => segment.kind !== "embed" || segment.embed.kind !== "command");

export const toStoredSegments = (
  segments: ReadonlyArray<ComposerSegment>,
): ReadonlyArray<ComposerSegment> =>
  segments.map((segment) =>
    segment.kind === "embed" && segment.embed.kind === "image" && segment.embed.previewUrl !== null
      ? { kind: "embed", embed: { ...segment.embed, previewUrl: null } }
      : segment,
  );

const removeEntry = (storage: DraftStorage, key: string): void => {
  try {
    storage.removeItem(key);
  } catch {
    return;
  }
};

const parseJson = (raw: string): Option.Option<unknown> => {
  try {
    return Option.some(JSON.parse(raw));
  } catch {
    return Option.none();
  }
};

export function readComposerDraft(
  storage: DraftStorage,
  draftKey: string,
): ReadonlyArray<ComposerSegment> | null {
  const key = composerDraftStorageKey(draftKey);
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const decoded = Option.flatMap(parseJson(raw), decodeStoredDraft);
  if (Option.isNone(decoded) || isEmptyComposerDraft(decoded.value.segments)) {
    removeEntry(storage, key);
    return null;
  }
  return toStoredSegments(decoded.value.segments);
}

export function writeComposerDraft(
  storage: DraftStorage,
  draftKey: string,
  segments: ReadonlyArray<ComposerSegment>,
): ComposerDraftWrite {
  const key = composerDraftStorageKey(draftKey);
  if (isEmptyComposerDraft(segments)) {
    removeEntry(storage, key);
    return "removed";
  }
  const serialized = JSON.stringify({ segments: toStoredSegments(segments) });
  if (serialized.length > MAX_COMPOSER_DRAFT_CHARS) {
    removeEntry(storage, key);
    return "too-large";
  }
  try {
    storage.setItem(key, serialized);
    return "saved";
  } catch {
    removeEntry(storage, key);
    return "failed";
  }
}

export const clearComposerDraft = (storage: DraftStorage, draftKey: string): void =>
  removeEntry(storage, composerDraftStorageKey(draftKey));
