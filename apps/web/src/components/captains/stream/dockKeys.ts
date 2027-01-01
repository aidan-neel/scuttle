import type { KeyboardEvent } from "react";

export type DockKey =
  | { readonly kind: "pick"; readonly index: number }
  | { readonly kind: "move"; readonly by: 1 | -1 }
  | { readonly kind: "primary" };

const EDITABLE = "input, textarea, [contenteditable]:not([contenteditable='false'])";

const editorOf = (target: EventTarget): Element | null =>
  target instanceof Element ? target.closest(EDITABLE) : null;

const editorText = (editor: Element): string =>
  editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement
    ? editor.value
    : (editor.textContent ?? "");

/** What a key press means to the dock, or null when it belongs to the composer or a button. */
export const dockKey = (event: KeyboardEvent, typedAnswer: boolean): DockKey | null => {
  const { key, target } = event;
  const onDock = target === event.currentTarget;
  if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
  const editor = editorOf(target);
  const onOption = target instanceof Element && target.closest("[role='radio']") !== null;
  const writing = editor !== null && editorText(editor).trim() !== "";

  if (key === "Enter" && !event.shiftKey) {
    return onDock || onOption || (editor !== null && (!writing || typedAnswer))
      ? { kind: "primary" }
      : null;
  }
  if (writing) return null;
  if (/^[1-9]$/.test(key)) return { kind: "pick", index: Number(key) - 1 };
  if ((onDock || editor !== null) && key === "ArrowDown") return { kind: "move", by: 1 };
  if ((onDock || editor !== null) && key === "ArrowUp") return { kind: "move", by: -1 };
  return null;
};
