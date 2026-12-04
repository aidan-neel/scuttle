import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $setSelection } from "lexical";
import { type ReactNode, useEffect, useState } from "react";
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

const runAfterLexicalCommand = (run: () => void) => queueMicrotask(run);

interface IssueDescriptionComposerProps {
  readonly controller: IssueDescriptionController;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}

// Holds the editor above the dialog so its content outlives the popup closing.
export function IssueDescriptionComposer({
  controller,
  onSubmit,
  children,
}: IssueDescriptionComposerProps) {
  const { editorRef, setSnapshot, addFiles } = controller;

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) {
      return false;
    }
    event.preventDefault();
    runAfterLexicalCommand(onSubmit);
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
      {children}
    </LexicalComposer>
  );
}

export function IssueDescriptionField({
  controller,
}: {
  readonly controller: IssueDescriptionController;
}) {
  const { contentRef, snapshot, edit } = controller;
  const [editor] = useLexicalComposerContext();
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const placed = snapshot.embeds.find(({ nodeKey }) => nodeKey === previewKey);

  // A selection kept while the field is unmounted pulls focus off the title when it remounts.
  useEffect(() => () => editor.update(() => $setSelection(null)), [editor]);

  return (
    <>
      <EmbedTokenContext value={{ onPreview: setPreviewKey }}>
        <div className="relative mt-2.5">
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                ref={contentRef}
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
        returnFocusRef={contentRef}
        onClose={() => setPreviewKey(null)}
        onRemove={() => {
          if (previewKey !== null) edit(() => $removeEmbedNode(previewKey));
        }}
        onMoveToInput={() => setPreviewKey(null)}
      />
    </>
  );
}
