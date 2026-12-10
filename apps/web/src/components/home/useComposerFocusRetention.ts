import { type RefObject, useEffect } from "react";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { focusEditorElement } from "@/lib/editorReturnFocus.ts";
import { openingViewTakesFocus, popupIsOpen, typesIntoComposer } from "@/lib/composerFocus.ts";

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
 * Focuses the composer when the view opens and when the reader starts typing with nothing else
 * focused. A press elsewhere is left alone, so a press outside the composer takes focus away.
 */
export function useComposerFocusRetention(
  composerId: string,
  // Kept so existing callers keep their call shape; the canvas no longer takes focus.
  _canvasRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!hasFinePointer()) return;
    if (openingViewTakesFocus(document.activeElement, popupIsOpen())) {
      returnFocusToComposer(composerId);
    }
  }, [composerId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!typesIntoComposer(event, document.activeElement, popupIsOpen())) return;
      focusDraftNow(composerId);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [composerId]);
}
