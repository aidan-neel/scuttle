import { type RefObject, useRef, useState } from "react";
import { focusEditorElement, focusLeft } from "./editorReturnFocus.ts";

const THREAD_VIEW = "[data-thread-view]";
const COMPOSER = "[data-composer-input]";

export interface OpenerReturnFocus {
  readonly popupRef: RefObject<HTMLDivElement | null>;
  readonly finalFocus: () => HTMLElement | boolean;
}

// For a confirm that leaves the page: the opener goes with the page, so Base UI's return is skipped
// while the page is leaving, and focus the leaving page sets stays where it went.
export const leavingReturnFocus = (
  popupRef: RefObject<HTMLDivElement | null>,
  leaving: RefObject<boolean>,
): OpenerReturnFocus => ({
  popupRef,
  finalFocus: () => !leaving.current && !focusLeft(popupRef.current),
});

// A dialog with no `Dialog.Trigger` returns focus to whatever had it as the dialog opened. macOS
// WebKit doesn't focus a clicked button, and a menu item unmounts as its dialog opens, so that is
// often <body>, and Base UI then falls back to the last control any earlier dialog returned to.
// Callers name the control that opened the dialog instead.
export function useOpenerReturnFocus() {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<HTMLElement | null>(null);
  // A list of rows hands these to every row, so they keep one identity for the life of the list.
  const [focus] = useState(() => {
    const rememberOpener = (opener: HTMLElement | null) => {
      openerRef.current = opener;
      composerRef.current =
        opener?.closest(THREAD_VIEW)?.querySelector<HTMLElement>(COMPOSER) ?? null;
    };

    // A `finalFocus` function turns off Base UI's own check, so this keeps it: focus that already
    // left the popup for the page stays where it went.
    const finalFocus = () => {
      if (focusLeft(popupRef.current)) return false;

      const opener = openerRef.current;
      if (opener === null) return true;
      if (opener.isConnected) return opener;

      const composer = composerRef.current;
      if (composer?.isConnected === true) queueMicrotask(() => focusEditorElement(composer));

      return false;
    };

    const returnFocus: OpenerReturnFocus = { popupRef, finalFocus };
    return { rememberOpener, returnFocus };
  });

  return focus;
}
