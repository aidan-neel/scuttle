import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getSelection, COMMAND_PRIORITY_CRITICAL, CUT_COMMAND, mergeRegister } from "lexical";
import { useEffect } from "react";
import { $isComposerEmbedNode } from "./ComposerEmbedNode.tsx";
import {
  $readSnapshot,
  COMPOSER_HISTORY_TAG,
  DRAFT_RESTORE_TAG,
  SUBMIT_CLEAR_TAG,
} from "./ComposerLexicalPlugins.tsx";
import { deleteUnsavedImages } from "./composerDrafts.ts";
import {
  type ComposerEmbed,
  deleteImageAttachment,
  resolveAttachmentBaseUrl,
} from "./composerEmbeds.ts";

const uploadedImageIds = (embeds: ReadonlyArray<ComposerEmbed>): ReadonlyArray<string> =>
  embeds.flatMap((embed) =>
    embed.kind === "image" && embed.attachment.id !== undefined ? [embed.attachment.id] : [],
  );

const $presentImageIds = (): ReadonlySet<string> =>
  new Set(uploadedImageIds($readSnapshot().embeds.map(({ embed }) => embed)));

const $selectedImageIds = (): ReadonlyArray<string> => {
  const nodes = $getSelection()?.getNodes() ?? [];

  return uploadedImageIds(nodes.filter($isComposerEmbedNode).map((node) => node.getEmbed()));
};

// Undo or paste can bring a removed chip back, so its upload is deleted only once the
// removal is final: the draft was sent, swapped for another draft, or the composer closed.
// History recall only hides the draft's chips, so it never counts as a removal.
export function ComposerImageDiscardPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    let present = editor.getEditorState().read($presentImageIds);
    const removed = new Set<string>();
    const cut = new Set<string>();
    const flush = () => {
      deleteUnsavedImages(removed, deleteImageAttachment);
      removed.clear();
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) flush();
    };

    resolveAttachmentBaseUrl().catch(() => undefined);
    window.addEventListener("pagehide", onPageHide);
    const unregister = mergeRegister(
      editor.registerCommand(
        CUT_COMMAND,
        () => {
          for (const id of $selectedImageIds()) cut.add(id);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      editor.registerUpdateListener(({ editorState, tags }) => {
        const next = editorState.read($presentImageIds);
        if (tags.has(SUBMIT_CLEAR_TAG) || tags.has(DRAFT_RESTORE_TAG)) {
          flush();
        } else if (!tags.has(COMPOSER_HISTORY_TAG)) {
          for (const id of present) if (!next.has(id) && !cut.has(id)) removed.add(id);
        }
        for (const id of next) removed.delete(id);
        present = next;
      }),
    );

    return () => {
      unregister();
      window.removeEventListener("pagehide", onPageHide);
      flush();
    };
  }, [editor]);

  return null;
}
