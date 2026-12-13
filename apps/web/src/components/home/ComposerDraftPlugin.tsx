import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { CLEAR_HISTORY_COMMAND } from "lexical";
import { useEffect, useLayoutEffect, useRef } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { $createComposerEmbedNode } from "./ComposerEmbedNode.tsx";
import {
  $rangeSelection,
  $readSnapshot,
  $setComposerPlainText,
  COMPOSER_HISTORY_TAG,
  DRAFT_RESTORE_TAG,
  isContentUpdate,
  keepFocusTags,
  readEditorContent,
  updatedEditorContent,
} from "./ComposerLexicalPlugins.tsx";
import { orderDraftChips, toDraftEmbed } from "./composerDraftEmbeds.ts";
import {
  adoptComposerDraft,
  createDraftAutosave,
  type DraftEmbed,
  type DraftImage,
  EMPTY_DRAFT,
  readComposerDraft,
  sameDraft,
  type SavedDraft,
} from "./composerDrafts.ts";
import {
  type ComposerEmbed,
  type ComposerSegment,
  restoreComposerEmbed,
  storedImageEmbed,
} from "./composerEmbeds.ts";
import { sameComposerEmbeds } from "./composerView.ts";

const savedDraftOf = (segments: ReadonlyArray<ComposerSegment>): SavedDraft => {
  let text = "";
  const images: DraftImage[] = [];
  const embeds: DraftEmbed[] = [];
  for (const segment of segments) {
    if (segment.kind === "text") {
      text += segment.text;
      continue;
    }
    const { embed } = segment;
    if (embed.kind !== "image") {
      embeds.push(toDraftEmbed(embed, text.length, images.length));
      continue;
    }
    if (embed.attachment.id === undefined) continue;
    const mimeType = embed.mimeType === undefined ? {} : { mimeType: embed.mimeType };
    images.push({
      id: embed.attachment.id,
      name: embed.name,
      ...mimeType,
      sizeBytes: embed.sizeBytes,
      at: text.length,
    });
  }

  return { text, images, embeds };
};

export const $readSavedDraft = (): SavedDraft => savedDraftOf($readSnapshot().segments);

/** Combines two drafts with a blank line between them, shifting the second's chip offsets. */
export const mergeSavedDrafts = (first: SavedDraft, second: SavedDraft): SavedDraft => {
  const firstEmpty =
    first.text.length === 0 && first.images.length === 0 && first.embeds.length === 0;
  if (firstEmpty) return second;
  const secondEmpty =
    second.text.length === 0 && second.images.length === 0 && second.embeds.length === 0;
  if (secondEmpty) return first;
  const sep = "\n\n";
  const textOffset = first.text.length + sep.length;
  const imageOffset = first.images.length;
  return {
    text: `${first.text}${sep}${second.text}`,
    images: [...first.images, ...second.images.map((img) => ({ ...img, at: img.at + textOffset }))],
    embeds: [
      ...first.embeds,
      ...second.embeds.map((item) => ({
        ...item,
        at: item.at + textOffset,
        imagesBefore: item.imagesBefore + imageOffset,
      })),
    ],
  };
};

export function $setSavedDraft({ text, images, embeds }: SavedDraft): void {
  $setComposerPlainText("");
  let from = 0;
  for (const chip of orderDraftChips(images, embeds)) {
    const at = Math.min(Math.max(chip.at, from), text.length);
    if (at > from) $rangeSelection().insertRawText(text.slice(from, at));
    const embed: ComposerEmbed =
      chip.kind === "image"
        ? storedImageEmbed(chip.image, null)
        : restoreComposerEmbed(chip.embed.embed);
    $rangeSelection().insertNodes([$createComposerEmbedNode(embed)]);
    from = at;
  }

  if (from < text.length) $rangeSelection().insertRawText(text.slice(from));
}

const desktopQuitSignal = () => {
  const bridge = getDesktopBridge();
  const onBeforeQuit = bridge?.onBeforeQuit;

  return onBeforeQuit === undefined ? undefined : (listener: () => void) => onBeforeQuit(listener);
};

export function ComposerDraftPlugin({
  draftKey,
  adoptDraftKey,
}: {
  readonly draftKey: string;
  readonly adoptDraftKey?: string | undefined;
}) {
  const [editor] = useLexicalComposerContext();
  const restoredKey = useRef<string | null>(null);

  const applyDraft = (key: string): SavedDraft => {
    const saved =
      adoptDraftKey === undefined ? readComposerDraft(key) : adoptComposerDraft(key, adoptDraftKey);
    const hasContent = readEditorContent(editor.getEditorState(), editor).segments.length > 0;
    if (saved !== null || hasContent) {
      editor.update(() => $setSavedDraft(saved ?? EMPTY_DRAFT), {
        tag: [DRAFT_RESTORE_TAG, ...keepFocusTags(editor)],
      });
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    }
    restoredKey.current = key;
    return saved ?? EMPTY_DRAFT;
  };

  // A switch fills the editor before paint. The first mount waits for the editor's own first paint,
  // whose setup would otherwise drop text that lands after the last chip.
  useLayoutEffect(() => {
    if (restoredKey.current === null || restoredKey.current === draftKey) return;
    applyDraft(draftKey);
  }, [draftKey, editor, adoptDraftKey]);

  useEffect(() => {
    const saved =
      restoredKey.current === draftKey
        ? (readComposerDraft(draftKey) ?? EMPTY_DRAFT)
        : applyDraft(draftKey);
    let last = saved;
    let lastEmbeds = readEditorContent(editor.getEditorState(), editor).embeds;
    const autosave = createDraftAutosave({ key: draftKey, onQuit: desktopQuitSignal() });
    const unregister = editor.registerUpdateListener((payload) => {
      const { tags } = payload;
      if (tags.has(DRAFT_RESTORE_TAG) || tags.has(COMPOSER_HISTORY_TAG)) return;
      if (!isContentUpdate(payload)) return;
      const content = updatedEditorContent(payload, editor);
      const embedsChanged = !sameComposerEmbeds(lastEmbeds, content.embeds);
      lastEmbeds = content.embeds;
      if (embedsChanged) {
        const draft = savedDraftOf(content.segments);
        if (sameDraft(draft, last)) return;
        last = draft;
        autosave.saveNow(draft);
        return;
      }
      // Typing only moves text, so the walk over the document waits for the save that needs it.
      // Read the captured snapshot so a later history recall never overwrites the unsent draft.
      const state = payload.editorState;
      autosave.queueLazy(() => {
        const draft = state.read($readSavedDraft);
        if (sameDraft(draft, last)) return null;
        last = draft;
        return draft;
      });
    });
    return () => {
      unregister();
      autosave.dispose();
    };
  }, [editor, draftKey, adoptDraftKey]);

  return null;
}
