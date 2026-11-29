import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  HISTORY_MERGE_TAG,
  type LexicalEditor,
  SKIP_SCROLL_INTO_VIEW_TAG,
  SKIP_SELECTION_FOCUS_TAG,
} from "lexical";
import { useEffect, useEffectEvent } from "react";
import {
  clearComposerDraft,
  type DraftStorage,
  defaultDraftStorage,
  readComposerDraft,
  withoutPlanChips,
  writeComposerDraft,
} from "./composerDraftStorage.ts";
import type { ComposerSegment } from "./composerEmbeds.ts";
import {
  $clearComposer,
  $readSnapshot,
  $setComposerSegments,
  COMPOSER_SUBMIT_CLEAR_TAG,
} from "./ComposerLexicalPlugins.tsx";

export const COMPOSER_DRAFT_RESTORE_TAG = "composer-draft-restore";
export const COMPOSER_DRAFT_SAVE_DELAY_MS = 300;

const RESTORE_TAGS = [
  COMPOSER_DRAFT_RESTORE_TAG,
  HISTORY_MERGE_TAG,
  SKIP_SELECTION_FOCUS_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
];

export function restoreComposerDraft(
  editor: LexicalEditor,
  storage: DraftStorage,
  draftKey: string,
  planActive: boolean,
): ReadonlyArray<ComposerSegment> | null {
  const stored = readComposerDraft(storage, draftKey);
  const restored = stored === null || planActive ? stored : withoutPlanChips(stored);
  if (restored !== null) {
    editor.update(() => $setComposerSegments(restored), { tag: RESTORE_TAGS });
  } else if (editor.getEditorState().read($readSnapshot).segments.length > 0) {
    editor.update(() => $clearComposer(), { tag: RESTORE_TAGS });
  }
  return restored;
}

export interface ComposerDraftPersistence {
  readonly flush: () => void;
  readonly dispose: () => void;
}

export function persistComposerDraft(
  editor: LexicalEditor,
  storage: DraftStorage,
  draftKey: string,
  delayMs = COMPOSER_DRAFT_SAVE_DELAY_MS,
): ComposerDraftPersistence {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const flush = () => {
    cancel();
    if (!dirty) return;
    dirty = false;
    writeComposerDraft(storage, draftKey, editor.getEditorState().read($readSnapshot).segments);
  };
  const unregister = editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => {
    if (tags.has(COMPOSER_DRAFT_RESTORE_TAG)) return;
    if (tags.has(COMPOSER_SUBMIT_CLEAR_TAG)) {
      cancel();
      dirty = false;
      clearComposerDraft(storage, draftKey);
      return;
    }
    if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return;
    dirty = true;
    cancel();
    timer = setTimeout(flush, delayMs);
  });
  return {
    flush,
    dispose: () => {
      flush();
      unregister();
    },
  };
}

interface ComposerDraftPluginProps {
  readonly draftKey: string;
  readonly planActive: boolean;
  readonly onRestore?: (segments: ReadonlyArray<ComposerSegment>) => void;
}

export function ComposerDraftPlugin({ draftKey, planActive, onRestore }: ComposerDraftPluginProps) {
  const [editor] = useLexicalComposerContext();
  const restore = useEffectEvent((storage: DraftStorage) => {
    const restored = restoreComposerDraft(editor, storage, draftKey, planActive);
    if (restored !== null) onRestore?.(restored);
  });

  useEffect(() => {
    const storage = defaultDraftStorage();
    if (storage === null) return;
    restore(storage);
    const persistence = persistComposerDraft(editor, storage, draftKey);
    window.addEventListener("pagehide", persistence.flush);
    return () => {
      window.removeEventListener("pagehide", persistence.flush);
      persistence.dispose();
    };
  }, [editor, draftKey]);

  return null;
}
