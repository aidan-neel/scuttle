import { createContext, type RefObject, use } from "react";
import { isEditableElement } from "./globalShortcuts.ts";

/** The draft editor of the composer that a tray popup belongs to. */
export interface ComposerEditorHandle {
  readonly element: RefObject<HTMLElement | null>;
  /** Focuses the draft at its own caret. */
  readonly focus: () => void;
}

export const ComposerEditorContext = createContext<ComposerEditorHandle | null>(null);

const OPEN_POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"]';

// Widgets that read letter keys themselves, such as typeahead in a list or a menu.
const COMPOSITE_WIDGET =
  '[role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="treegrid"], [role="grid"], [role="tablist"], [role="radiogroup"], [role="dialog"], [role="alertdialog"]';

const INTERACTIVE =
  'a, button, input, textarea, select, label, summary, details, iframe, img, svg, video, canvas, pre, code, [contenteditable], [tabindex], [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="textbox"], [role="combobox"], [role="dialog"], [role="alertdialog"]';

type TypingKey = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "defaultPrevented"
>;

export const popupIsOpen = (root: ParentNode = document): boolean =>
  root.querySelector(OPEN_POPUP) !== null;

const isPasteChord = (event: TypingKey) =>
  (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "v";

// Space presses focused buttons and scrolls the page; a bare slash already focuses the composer.
const isPrintable = (event: TypingKey) =>
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey &&
  [...event.key].length === 1 &&
  event.key !== " " &&
  event.key !== "/";

const isBody = (element: Element | null) => element === null || element.tagName === "BODY";

/** Whether focus can move to the composer without leaving a field, a popup, or a list's typeahead. */
export const canTakeComposerFocus = (active: Element | null, popupOpen: boolean): boolean => {
  if (popupOpen) return false;
  if (isBody(active)) return true;

  return !isEditableElement(active) && active?.closest(COMPOSITE_WIDGET) === null;
};

/** A view that opens takes focus from a click, never from a control the reader reached by keyboard. */
export const openingViewTakesFocus = (active: Element | null, popupOpen: boolean): boolean =>
  canTakeComposerFocus(active, popupOpen) && (isBody(active) || !active?.matches(":focus-visible"));

/** A printable key or a paste outside any field should land in the composer. */
export const typesIntoComposer = (
  event: TypingKey,
  active: Element | null,
  popupOpen: boolean,
): boolean => {
  if (event.defaultPrevented || event.isComposing) return false;
  if (!isPrintable(event) && !isPasteChord(event)) return false;

  return canTakeComposerFocus(active, popupOpen);
};

const hasOwnText = (element: Element) =>
  [...element.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
  );

/** A press on the canvas's empty space: not a control, not text a reader may want to select. */
export const isCanvasWhitespace = (target: Element, canvas: Element): boolean => {
  if (!canvas.contains(target)) return false;
  const control = target.closest(INTERACTIVE);
  if (control !== null && control !== canvas && canvas.contains(control)) return false;

  return !hasOwnText(target);
};

const composerRoot = (editor: HTMLElement) => editor.closest("[data-composer]");

const focusStaysNear = (editor: HTMLElement, popup: Element | null) => {
  const active = document.activeElement;

  return (
    isBody(active) ||
    popup?.contains(active) === true ||
    composerRoot(editor)?.contains(active) === true
  );
};

/**
 * Hands focus from a tray popup closed by pointer to its composer's draft rather than to the
 * trigger. A keyboard close returns to the trigger, so the reader keeps their place in the tray.
 * Focus that went on to a dialog or another field stays there. Outside a composer, Base UI decides.
 */
export function useComposerReturnFocus(popupRef: RefObject<HTMLElement | null>) {
  const handle = use(ComposerEditorContext);
  if (handle === null) return undefined;

  return (closeType: string) => {
    const editor = handle.element.current;
    if (editor === null || !editor.isConnected) return true;
    if (!focusStaysNear(editor, popupRef.current)) return false;
    if (closeType === "keyboard") return true;
    queueMicrotask(() => {
      if (focusStaysNear(editor, popupRef.current)) handle.focus();
    });

    return false;
  };
}
