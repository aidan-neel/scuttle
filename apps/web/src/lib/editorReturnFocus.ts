import { getNearestEditorFromDOMNode, type LexicalEditor } from "lexical";
import { type RefObject, useLayoutEffect, useRef } from "react";

// Base UI returns focus with `element.focus()`. Once the DOM selection has left a Lexical editor
// (a focused input takes it everywhere, and macOS WebKit drops it as soon as focus moves), that
// lands the caret at offset 0. `editor.focus()` writes the editor's own selection back instead.
// `owner` names the editor to return to even when focus was elsewhere as the popup opened.
export function useEditorReturnFocus(open: boolean, owner?: RefObject<HTMLElement | null>) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<LexicalEditor | null>(null);
  const openRef = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    editorRef.current = getNearestEditorFromDOMNode(owner?.current ?? document.activeElement);
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, [open, owner]);

  // A `finalFocus` function turns off Base UI's own check, so this keeps it: focus that already
  // left the popup for the page stays where it went.
  const finalFocus = () => {
    if (focusLeft(popupRef.current)) return false;

    const editor = editorRef.current;
    if (editor === null || editor.getRootElement()?.isConnected !== true) return true;
    queueMicrotask(() => {
      if (!openRef.current) editor.focus();
    });

    return false;
  };

  return { popupRef, finalFocus };
}

export const focusIsLost = () =>
  document.activeElement === null || document.activeElement === document.body;

// True once focus has moved from `container` to another control, where a focus return leaves it.
export const focusLeft = (container: Element | null) =>
  !focusIsLost() && container?.contains(document.activeElement) !== true;

// For focus that returns to a composer outside Base UI: the same `editor.focus()` caret restore.
export function focusEditorElement(element: HTMLElement) {
  const editor = getNearestEditorFromDOMNode(element);
  if (editor === null) {
    element.focus({ preventScroll: true });
    return;
  }

  editor.focus();
}

const MOUNT_WAIT_MS = 3_000;

// After a navigation, the target page can still be loading. Focus its control once it mounts,
// unless the reader has put focus somewhere else by then. Focus still inside `leaving`, such as a
// dialog that is animating out, counts as lost.
export function focusWhenMounted(id: string, leaving: Element | null = null) {
  const tryFocus = () => {
    const element = document.getElementById(id);
    if (element === null) return false;
    if (focusIsLost() || leaving?.contains(document.activeElement) === true) {
      focusEditorElement(element);
    }

    return true;
  };
  if (tryFocus()) return;

  const observer = new MutationObserver(() => {
    if (tryFocus()) stop();
  });
  const timer = setTimeout(stop, MOUNT_WAIT_MS);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
}
