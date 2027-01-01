import { type RefObject, useRef, useState } from "react";
import type { SettledNotice } from "@/components/shell/SettleToast.tsx";
import { focusIsLost } from "@/lib/editorReturnFocus.ts";
import { focusFirstAvailable, removalNeighbors } from "@/lib/removalFocus.ts";

export interface SettleRequest {
  /** The row's `data-thread-row`. */
  readonly id: string;
  readonly title: string;
  readonly settle: () => Promise<boolean>;
  readonly reopen: () => Promise<boolean>;
}

interface UndoNotice extends SettledNotice {
  readonly reopen: () => Promise<boolean>;
}

/** Settles a row, hands its focus to the next one and offers Undo. */
export function useSettle(
  sidebarRef: RefObject<HTMLElement | null>,
  fallbackRef: RefObject<HTMLElement | null>,
) {
  const [notice, setNotice] = useState<UndoNotice | null>(null);

  const menuTargets = useRef<ReadonlyArray<HTMLElement | null>>([]);
  const moveFocusPastRow = (id: string) => {
    const rows = [
      ...(sidebarRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") ?? []),
    ];
    const isSettled = (row: HTMLElement) => row.dataset.threadRow === id;
    const targets = [...removalNeighbors(rows, isSettled), fallbackRef.current];
    if (rows.find(isSettled)?.closest("li")?.contains(document.activeElement) === true) {
      focusFirstAvailable(targets);
      return;
    }
    menuTargets.current = targets;
  };

  const settle = async ({ id, title, settle: run, reopen }: SettleRequest) => {
    moveFocusPastRow(id);
    const next: UndoNotice = { id, title, reopen };
    setNotice(next);
    if (!(await run())) setNotice((current) => (current === next ? null : current));
  };

  return {
    onMenuClosed: () => {
      const targets = menuTargets.current;
      if (targets.length === 0) return;
      menuTargets.current = [];
      requestAnimationFrame(() => {
        if (focusIsLost()) focusFirstAvailable(targets);
      });
    },
    notice,
    settle,
    undo: () => {
      void notice?.reopen();
      setNotice(null);
    },
    dismiss: () => setNotice(null),
  };
}
