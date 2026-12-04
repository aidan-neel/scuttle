import { getNearestEditorFromDOMNode, type LexicalEditor } from "lexical";
import { useLayoutEffect, useRef } from "react";

// Base UI returns focus with `element.focus()`. Once the DOM selection has left a Lexical editor
// (a focused input takes it everywhere, and macOS WebKit drops it as soon as focus moves), that
// lands the caret at offset 0. `editor.focus()` writes the editor's own selection back instead.
export function useEditorReturnFocus(open: boolean) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<LexicalEditor | null>(null);
  const openRef = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    editorRef.current = getNearestEditorFromDOMNode(document.activeElement);
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, [open]);

  // A `finalFocus` function turns off Base UI's own check, so this keeps it: focus that already
  // left the popup for the page stays where it went.
  const finalFocus = () => {
    const active = document.activeElement;
    if (active !== null && active !== document.body && !popupRef.current?.contains(active)) {
      return false;
    }

    const editor = editorRef.current;
    if (editor === null || editor.getRootElement()?.isConnected !== true) return true;
    queueMicrotask(() => {
      if (!openRef.current) editor.focus();
    });

    return false;
  };

  return { popupRef, finalFocus };
}
