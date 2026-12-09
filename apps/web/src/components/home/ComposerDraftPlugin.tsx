import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { CLEAR_HISTORY_COMMAND } from "lexical";
import { useEffect } from "react";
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
import {
  orderDraftChips,
  sameDraftChips,
  sameDraftOffsets,
  toDraftEmbed,
} from "./composerDraftEmbeds.ts";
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

  useEffect(() => {
    const saved =
      adoptDraftKey === undefined
        ? readComposerDraft(draftKey)
        : adoptComposerDraft(draftKey, adoptDraftKey);
    const hasContent = readEditorContent(editor.getEditorState(), editor).segments.length > 0;
    if (saved !== null || hasContent) {
      editor.update(() => $setSavedDraft(saved ?? EMPTY_DRAFT), {
        tag: [DRAFT_RESTORE_TAG, ...keepFocusTags(editor)],
      });
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    }
    let last = saved ?? EMPTY_DRAFT;
    const autosave = createDraftAutosave({ key: draftKey, onQuit: desktopQuitSignal() });
    const unregister = editor.registerUpdateListener((payload) => {
      const { tags } = payload;
      if (tags.has(DRAFT_RESTORE_TAG) || tags.has(COMPOSER_HISTORY_TAG)) return;
      if (!isContentUpdate(payload)) return;
      const draft = savedDraftOf(updatedEditorContent(payload, editor).segments);
      if (sameDraft(draft, last)) return;
      const chipsChanged =
        !sameDraftChips(draft, last) ||
        (draft.text === last.text && !sameDraftOffsets(draft, last));
      last = draft;
      if (chipsChanged) autosave.saveNow(draft);
      else autosave.queue(draft);
    });
    return () => {
      unregister();
      autosave.dispose();
    };
  }, [editor, draftKey, adoptDraftKey]);

  return null;
}
