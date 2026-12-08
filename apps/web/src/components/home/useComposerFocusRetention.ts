import { type RefObject, useEffect } from "react";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { focusEditorElement } from "@/lib/editorReturnFocus.ts";
import {
  isCanvasWhitespace,
  openingViewTakesFocus,
  popupIsOpen,
  typesIntoComposer,
} from "@/lib/composerFocus.ts";

// A touch screen would raise its keyboard over the page every time a conversation opened.
const hasFinePointer = () => window.matchMedia("(pointer: fine)").matches;

// The key's own character lands wherever focus sits once keydown returns, so this moves focus
// before then. A question holding the composer waits for a click, so a stray key never answers it.
const focusDraftNow = (composerId: string) => {
  const draft = document.getElementById(composerId);
  if (draft === null || draft.closest("[inert]") !== null) return;
  draft.focus({ preventScroll: true });
  focusEditorElement(draft);
};

/**
 * Keeps the reader's place in the composer: focus lands there when the view opens, after a press on
 * the canvas's empty space, and when the reader starts typing with nothing else focused.
 */
export function useComposerFocusRetention(
  composerId: string,
  canvasRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!hasFinePointer()) return;
    if (openingViewTakesFocus(document.activeElement, popupIsOpen())) {
      returnFocusToComposer(composerId);
    }
  }, [composerId]);

  useEffect(() => {
    const canvas = canvasRef.current;

    const onClick = (event: MouseEvent) => {
      if (canvas === null || event.button !== 0 || event.defaultPrevented) return;
      if (!(event.target instanceof Element) || !isCanvasWhitespace(event.target, canvas)) return;
      if (window.getSelection()?.isCollapsed === false || popupIsOpen()) return;
      returnFocusToComposer(composerId);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!typesIntoComposer(event, document.activeElement, popupIsOpen())) return;
      focusDraftNow(composerId);
    };

    canvas?.addEventListener("click", onClick);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      canvas?.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [composerId, canvasRef]);
}
