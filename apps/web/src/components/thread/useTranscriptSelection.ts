import { type RefObject, useEffect } from "react";
import { isEditableElement, isSelectAllChord, selectsOwnText } from "@/lib/globalShortcuts.ts";
import { REVEAL_ALL_TURNS_EVENT } from "./turnWindow.ts";

const DRAG_SLOP_PX = 4;
const TURN = "article[data-turn-id]";
const SPANS_TURNS = "data-spans-turns";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Whether a select-all pressed at `target` belongs to the transcript instead of the page. */
export const selectAllBelongsTo = (
  root: Element,
  target: EventTarget | null,
  selection: Pick<Selection, "anchorNode"> | null,
): boolean => {
  if (target instanceof Node && root.contains(target)) return !selectsOwnText(target);
  const resting =
    target === null || target === document.body || target === document.documentElement;
  const anchor = selection?.anchorNode;

  return resting && anchor !== null && anchor !== undefined && root.contains(anchor);
};

/** A press that moved and left text selected under the pointer was a drag selection, not a click. */
export const endsTextDrag = (
  down: Point | null,
  up: Point,
  selection: Pick<Selection, "isCollapsed" | "rangeCount" | "getRangeAt"> | null,
  target: Node,
): boolean => {
  if (down === null || selection === null || selection.isCollapsed) return false;
  if (selection.rangeCount === 0) return false;
  if (Math.hypot(up.x - down.x, up.y - down.y) <= DRAG_SLOP_PX) return false;

  return selection.getRangeAt(0).intersectsNode(target);
};

const turnOf = (node: Node | null): Element | null =>
  (node instanceof Element ? node : (node?.parentElement ?? null))?.closest(TURN) ?? null;

/**
 * Whether two nodes outside the transcript share an ancestor that leaves the transcript out. A
 * range between them then cannot reach it, which saves `intersectsNode` from laying anything out.
 */
const confinedOutside = (root: Element, from: Node, to: Node): boolean => {
  for (let node: Node | null = from; node !== null && node !== root; node = node.parentNode) {
    if (!node.contains(to)) continue;
    return !node.contains(root);
  }
  return false;
};

/**
 * Whether the selection reaches past one turn. Turns off screen skip their layout and drop out of
 * the selected text, so a selection like this needs every turn laid out in full.
 */
export const selectionSpansTurns = (
  root: Element,
  selection: Pick<
    Selection,
    "isCollapsed" | "rangeCount" | "getRangeAt" | "anchorNode" | "focusNode"
  > | null,
): boolean => {
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return false;

  const { anchorNode, focusNode } = selection;
  if (anchorNode !== null && focusNode !== null) {
    const anchorIn = root.contains(anchorNode);
    if (anchorIn !== root.contains(focusNode)) return true;
    if (anchorIn) {
      const turn = turnOf(anchorNode);
      return turn === null || turn !== turnOf(focusNode);
    }
    // A field or dialog outside the transcript holds both ends of the selection.
    if (confinedOutside(root, anchorNode, focusNode)) return false;
  }

  return selection.getRangeAt(0).intersectsNode(root);
};

/** A field or dialog outside the transcript owns the selection, so it cannot span turns. */
const selectionIsElsewhere = (root: Element): boolean => {
  const active = document.activeElement;
  if (active === null || root.contains(active)) return false;
  return isEditableElement(active) || active.closest("dialog, [role='dialog']") !== null;
};

/**
 * Lets the reader drag across the whole transcript and copy it. Ctrl/Cmd+A selects the transcript
 * instead of the page around it, after the turn window has mounted every turn, and the click that
 * ends a drag selection doesn't open an embed.
 */
export function useTranscriptSelection(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    let down: Point | null = null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isSelectAllChord(event)) return;
      const selection = window.getSelection();
      if (selection === null || !selectAllBelongsTo(root, event.target, selection)) return;
      event.preventDefault();
      root.dispatchEvent(new Event(REVEAL_ALL_TURNS_EVENT));
      selection.selectAllChildren(root);
    };

    const onPointerDown = (event: PointerEvent) => {
      down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    };

    const onClick = (event: MouseEvent) => {
      const press = down;
      down = null;
      if (!(event.target instanceof Node)) return;
      const up = { x: event.clientX, y: event.clientY };
      if (!endsTextDrag(press, up, window.getSelection(), event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    // Every keystroke in a field and every drag step reports a selection, so the check runs once
    // per frame, and never while a field or dialog outside the transcript holds focus.
    let frame: number | null = null;
    const apply = () => {
      frame = null;
      const spans = selectionSpansTurns(root, window.getSelection());
      if (spans !== root.hasAttribute(SPANS_TURNS)) root.toggleAttribute(SPANS_TURNS, spans);
    };
    const onSelectionChange = () => {
      if (selectionIsElsewhere(root)) {
        if (root.hasAttribute(SPANS_TURNS)) root.removeAttribute(SPANS_TURNS);
        return;
      }
      frame ??= requestAnimationFrame(apply);
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("selectionchange", onSelectionChange);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("click", onClick, true);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("selectionchange", onSelectionChange);
      root.removeAttribute(SPANS_TURNS);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("click", onClick, true);
    };
  }, [rootRef]);
}
