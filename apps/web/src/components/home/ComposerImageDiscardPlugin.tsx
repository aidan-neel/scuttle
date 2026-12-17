import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getSelection, COMMAND_PRIORITY_CRITICAL, CUT_COMMAND, mergeRegister } from "lexical";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useEffect } from "react";
import { $isComposerEmbedNode } from "./ComposerEmbedNode.tsx";
import {
  COMPOSER_HISTORY_TAG,
  DRAFT_RESTORE_TAG,
  type EditorContent,
  isContentUpdate,
  readEditorContent,
  SUBMIT_CLEAR_TAG,
  updatedEditorContent,
} from "./ComposerLexicalPlugins.tsx";
import {
  type ComposerEmbed,
  deleteImageAttachment,
  resolveAttachmentBaseUrl,
} from "./composerEmbeds.ts";
import {
  cancelImageDiscards,
  deleteUnsavedImages,
  queueUndoableImageDiscards,
} from "./composerImageDiscards.ts";

const uploadedImageIds = (embeds: ReadonlyArray<ComposerEmbed>): ReadonlyArray<string> =>
  embeds.flatMap((embed) =>
    (embed.kind === "image" || embed.kind === "lens") && embed.attachment.id !== undefined
      ? [embed.attachment.id]
      : [],
  );

const presentImageIds = ({ embeds }: EditorContent): ReadonlySet<string> =>
  new Set(uploadedImageIds(embeds.map(({ embed }) => embed)));

const $selectedImageIds = (): ReadonlyArray<string> => {
  const nodes = $getSelection()?.getNodes() ?? [];

  return uploadedImageIds(nodes.filter($isComposerEmbedNode).map((node) => node.getEmbed()));
};

// Undo or paste can bring a removed chip back, so its upload is deleted only once the
// removal is final: the draft was sent, swapped for another draft, or the composer closed.
// History recall only hides the draft's chips, so it never counts as a removal.
export function ComposerImageDiscardPlugin() {
  const target = useWorkspaceTarget();
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    let present = presentImageIds(readEditorContent(editor.getEditorState(), editor));
    const removed = new Set<string>();
    const cut = new Set<string>();
    const flush = () => {
      deleteUnsavedImages(
        removed,
        (id) => deleteImageAttachment(id, target),
        undefined,
        target.kind === "local",
      );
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
      editor.registerUpdateListener((payload) => {
        const { tags } = payload;
        const settles = tags.has(SUBMIT_CLEAR_TAG) || tags.has(DRAFT_RESTORE_TAG);
        if (!settles && !isContentUpdate(payload)) return;
        const next = presentImageIds(updatedEditorContent(payload, editor));
        if (settles) {
          flush();
        } else if (!tags.has(COMPOSER_HISTORY_TAG)) {
          const dropped = [...present].filter((id) => !next.has(id) && !cut.has(id));
          for (const id of dropped) removed.add(id);
          if (target.kind === "local") queueUndoableImageDiscards(dropped);
        }
        const restored = [...next].filter((id) => removed.has(id));
        for (const id of restored) removed.delete(id);
        if (target.kind === "local") cancelImageDiscards(restored);
        present = next;
      }),
    );

    return () => {
      unregister();
      window.removeEventListener("pagehide", onPageHide);
      flush();
    };
  }, [editor, target]);

  return null;
}
