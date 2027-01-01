import { type RefObject, useEffect, useState } from "react";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import type { SelectedPassage } from "../steering/index.ts";

const readPassage = (root: Element): SelectedPassage | null => {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null;
  if (isEditableElement(document.activeElement) && root.contains(document.activeElement)) {
    return null;
  }
  const text = selection.toString().trim();
  return text === "" ? null : { text, anchor: selection.getRangeAt(0).cloneRange() };
};

/** The text selected inside `rootRef`, once the drag or Shift+arrow that selects it has ended. */
export function useSelectedPassage(rootRef: RefObject<HTMLElement | null>) {
  const [passage, setPassage] = useState<SelectedPassage | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    let pressed = false;
    let timer = 0;
    const settle = () => {
      window.clearTimeout(timer);
      // A click clears the old selection only after its pointerup.
      timer = window.setTimeout(() => setPassage(readPassage(root)));
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !root.contains(event.target)) return;
      pressed = true;
      setPassage(null);
    };
    const onPointerUp = () => {
      if (!pressed) return;
      pressed = false;
      settle();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key === "Shift") settle();
    };
    const onSelectionChange = () => {
      if (document.getSelection()?.isCollapsed !== false) setPassage(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [rootRef]);

  return { passage, clear: () => setPassage(null) };
}
