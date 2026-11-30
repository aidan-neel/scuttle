import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { useRef, useState } from "react";
import { EmbedTokenContext } from "@/components/home/ComposerEmbedNode.tsx";
import { ComposerEmbedPreviewDialog } from "@/components/home/ComposerEmbedPreviewDialog.tsx";
import {
  $removeEmbedNode,
  COMPOSER_EDITOR_CONFIG,
  ComposerEditorPlugin,
  classifyComposerPaste,
} from "@/components/home/ComposerLexicalPlugins.tsx";
import type { IssueDescriptionController } from "./useIssueDescription.ts";

const EDITOR_CONFIG = { ...COMPOSER_EDITOR_CONFIG, namespace: "scuttle-issue-description" };

interface IssueDescriptionEditorProps {
  readonly controller: IssueDescriptionController;
  readonly onSubmit: () => void;
}

export function IssueDescriptionEditor({ controller, onSubmit }: IssueDescriptionEditorProps) {
  const { editorRef, snapshot, setSnapshot, edit, addFiles } = controller;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const placed = snapshot.embeds.find(({ nodeKey }) => nodeKey === previewKey);

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) {
      return false;
    }
    event.preventDefault();
    // Submitting inside the key command would commit the editor while Lexical still handles it.
    queueMicrotask(onSubmit);
    return true;
  };

  const onPaste = (event: ClipboardEvent): boolean => {
    const paste = classifyComposerPaste(event);
    if (paste?.kind !== "files") return false;
    event.preventDefault();
    void addFiles(paste.files);
    return true;
  };

  return (
    <LexicalComposer initialConfig={EDITOR_CONFIG}>
      <EditorRefPlugin editorRef={editorRef} />
      <ComposerEditorPlugin onKeyDown={onKeyDown} onPaste={onPaste} onUpdate={setSnapshot} />
      <HistoryPlugin />
      <EmbedTokenContext value={{ onPreview: setPreviewKey }}>
        <div className="relative mt-2.5">
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                ref={rootRef}
                aria-label="Description"
                aria-multiline
                className="block max-h-[min(40dvh,22rem)] min-h-28 w-full overflow-x-hidden overflow-y-auto text-body leading-[1.6] break-words whitespace-pre-wrap text-fg-secondary caret-fg outline-none"
              />
            }
            placeholder={
              <div className="pointer-events-none absolute inset-x-0 top-0 truncate text-body leading-[1.6] text-fg-faint select-none">
                Add description or images…
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
      </EmbedTokenContext>
      <ComposerEmbedPreviewDialog
        embed={placed?.embed.kind === "image" ? placed.embed : null}
        returnFocusRef={rootRef}
        onClose={() => setPreviewKey(null)}
        onRemove={() => {
          if (previewKey !== null) edit(() => $removeEmbedNode(previewKey));
        }}
        onMoveToInput={() => setPreviewKey(null)}
      />
    </LexicalComposer>
  );
}
