import { CLEAR_HISTORY_COMMAND, type LexicalEditor } from "lexical";
import { useEffect, useRef, useState } from "react";
import {
  $clearComposer,
  $insertEmbedsAtSelection,
  $readSnapshot,
  EMPTY_SNAPSHOT,
  type EditorSnapshot,
} from "@/components/home/ComposerLexicalPlugins.tsx";
import {
  deleteImageAttachment,
  serializeComposerSegments,
  uploadImageAttachment,
} from "@/components/home/composerEmbeds.ts";
import { useComposerFileIngest } from "@/components/home/useComposerFileIngest.ts";
import { createIssueImageDraft, screenIssueImages } from "./issueImages.ts";

export function useIssueDescription({ locked }: { readonly locked: boolean }) {
  const [snapshot, setSnapshot] = useState<EditorSnapshot>(EMPTY_SNAPSHOT);
  const [imageDraft] = useState(() =>
    createIssueImageDraft({ upload: uploadImageAttachment, remove: deleteImageAttachment }),
  );
  const editorRef = useRef<LexicalEditor | null>(null);
  const blobUrlsRef = useRef(new Set<string>());

  const revokeBlobUrls = () => {
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current.clear();
  };

  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) imageDraft.discard();
    };
    imageDraft.open();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      imageDraft.discard();
      revokeBlobUrls();
    };
  }, [imageDraft]);

  const edit = (fn: () => void) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.update(fn);
    editor.focus();
  };

  const attachedCount = snapshot.embeds.length;
  const ingest = useComposerFileIngest({
    blobUrlsRef,
    insertEmbeds: (embeds) => edit(() => $insertEmbedsAtSelection(embeds)),
    screenFiles: (files) =>
      locked
        ? { accepted: [], error: "Wait for the issue to finish saving." }
        : screenIssueImages(files, attachedCount),
    uploadImage: imageDraft.upload,
  });

  const read = () => {
    const draft = serializeComposerSegments(editorRef.current?.read($readSnapshot).segments ?? []);
    const ids = (draft?.attachments ?? []).flatMap(({ id }) => (id === undefined ? [] : [id]));
    return { description: draft?.prompt ?? "", attachmentIds: [...new Set(ids)] };
  };

  const clear = () => {
    editorRef.current?.update(() => $clearComposer());
    editorRef.current?.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    revokeBlobUrls();
  };

  return {
    ...ingest,
    editorRef,
    snapshot,
    setSnapshot,
    edit,
    read,
    clear,
    submitImages: imageDraft.submit,
  };
}

export type IssueDescriptionController = ReturnType<typeof useIssueDescription>;
