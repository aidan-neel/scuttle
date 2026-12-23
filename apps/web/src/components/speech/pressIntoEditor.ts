import type { MouseEvent } from "react";

/** Dictation's text covers the draft, so pressing it goes to the draft, where Enter sends. */
export const pressIntoEditor = (event: MouseEvent, focusEditor: () => void): void => {
  event.preventDefault();
  focusEditor();
};
