import { type RefObject, useEffect } from "react";
import { isSelectAllChord, selectsOwnText } from "@/lib/globalShortcuts.ts";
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
  if (!selection.getRangeAt(0).intersectsNode(root)) return false;
  const { anchorNode, focusNode } = selection;
  if (!root.contains(anchorNode) || !root.contains(focusNode)) return true;
  const turn = turnOf(anchorNode);

  return turn === null || turn !== turnOf(focusNode);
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

    const onSelectionChange = () => {
      root.toggleAttribute(SPANS_TURNS, selectionSpansTurns(root, window.getSelection()));
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("selectionchange", onSelectionChange);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("click", onClick, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("selectionchange", onSelectionChange);
      root.removeAttribute(SPANS_TURNS);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("click", onClick, true);
    };
  }, [rootRef]);
}
