import { useEffect, useRef } from "react";
import { isEditableElement } from "@/lib/globalShortcuts.ts";

/** Moves focus to the dock when a question opens, so its keys work. Never interrupts typing. */
export const useDockFocus = (openAskId: string | null) => {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(openAskId);

  useEffect(() => {
    if (shown.current === openAskId) return;
    shown.current = openAskId;
    const active = document.activeElement;
    if (root.current?.contains(active) || isEditableElement(active)) return;
    const lost = active === null || active === document.body;
    if (openAskId !== null || lost) root.current?.focus({ preventScroll: true });
  }, [openAskId]);

  return root;
};
