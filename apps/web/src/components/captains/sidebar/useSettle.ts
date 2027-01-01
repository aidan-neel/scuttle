import { type RefObject, useState } from "react";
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
    // A menu hands focus back to the row as it closes, just before the row goes.
    requestAnimationFrame(() => {
      if (focusIsLost()) focusFirstAvailable(targets);
    });
  };

  const settle = async ({ id, title, settle: run, reopen }: SettleRequest) => {
    moveFocusPastRow(id);
    const next: UndoNotice = { id, title, reopen };
    setNotice(next);
    if (!(await run())) setNotice((current) => (current === next ? null : current));
  };

  return {
    notice,
    settle,
    undo: () => {
      void notice?.reopen();
      setNotice(null);
    },
    dismiss: () => setNotice(null),
  };
}
