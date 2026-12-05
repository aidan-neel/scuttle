import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { CLEAR_HISTORY_COMMAND } from "lexical";
import { useEffect } from "react";
import { $createComposerEmbedNode } from "./ComposerEmbedNode.tsx";
import {
  $rangeSelection,
  $readSnapshot,
  $setComposerPlainText,
  COMPOSER_HISTORY_TAG,
  DRAFT_RESTORE_TAG,
  keepFocusTags,
} from "./ComposerLexicalPlugins.tsx";
import {
  createDraftAutosave,
  type DraftImage,
  EMPTY_DRAFT,
  readComposerDraft,
  type SavedDraft,
} from "./composerDrafts.ts";
import { storedImageEmbed } from "./composerEmbeds.ts";

export function $readSavedDraft(): SavedDraft {
  let text = "";
  const images: DraftImage[] = [];
  for (const segment of $readSnapshot().segments) {
    if (segment.kind === "text") {
      text += segment.text;
      continue;
    }
    const { embed } = segment;
    if (embed.kind !== "image" || embed.attachment.id === undefined) continue;
    const mimeType = embed.mimeType === undefined ? {} : { mimeType: embed.mimeType };
    images.push({
      id: embed.attachment.id,
      name: embed.name,
      ...mimeType,
      sizeBytes: embed.sizeBytes,
      at: text.length,
    });
  }

  return { text, images };
}

export function $setSavedDraft({ text, images }: SavedDraft): void {
  $setComposerPlainText("");
  let from = 0;
  for (const image of images) {
    const at = Math.min(Math.max(image.at, from), text.length);
    if (at > from) $rangeSelection().insertRawText(text.slice(from, at));
    $rangeSelection().insertNodes([$createComposerEmbedNode(storedImageEmbed(image, null))]);
    from = at;
  }

  if (from < text.length) $rangeSelection().insertRawText(text.slice(from));
}

const sameDraft = (a: SavedDraft, b: SavedDraft) => JSON.stringify(a) === JSON.stringify(b);

export function ComposerDraftPlugin({ draftKey }: { readonly draftKey: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const saved = readComposerDraft(draftKey);
    const hasContent = editor.getEditorState().read(() => $readSnapshot().segments.length > 0);
    if (saved !== null || hasContent) {
      editor.update(() => $setSavedDraft(saved ?? EMPTY_DRAFT), {
        tag: [DRAFT_RESTORE_TAG, ...keepFocusTags(editor)],
      });
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    }
    let last = saved ?? EMPTY_DRAFT;
    const autosave = createDraftAutosave({ key: draftKey });
    const unregister = editor.registerUpdateListener(({ editorState, tags }) => {
      if (tags.has(DRAFT_RESTORE_TAG) || tags.has(COMPOSER_HISTORY_TAG)) return;
      const draft = editorState.read($readSavedDraft, { editor });
      if (sameDraft(draft, last)) return;
      last = draft;
      autosave.queue(draft);
    });
    return () => {
      unregister();
      autosave.dispose();
    };
  }, [editor, draftKey]);

  return null;
}
