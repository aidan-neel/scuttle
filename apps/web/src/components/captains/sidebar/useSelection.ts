import type { ThreadId } from "@scuttle/shared/ids";
import { type MouseEvent, useState } from "react";

export interface SidebarSelection {
  readonly ids: ReadonlySet<ThreadId>;
  readonly toggle: (threadId: ThreadId) => void;
  readonly clear: () => void;
  /** Takes the click when it selects, and leaves it to open the thread otherwise. */
  readonly onRowClick: (event: MouseEvent, threadId: ThreadId) => void;
}

/** Ctrl or Cmd click toggles, Shift click extends, and plain clicks toggle while anything is selected. */
export function useSelection(order: ReadonlyArray<ThreadId>): SidebarSelection {
  const [picked, setPicked] = useState<ReadonlySet<ThreadId>>(new Set());
  const [anchor, setAnchor] = useState<ThreadId | null>(null);
  const ids = new Set(order.filter((id) => picked.has(id)));

  const toggle = (threadId: ThreadId) => {
    const next = new Set(ids);
    if (!next.delete(threadId)) next.add(threadId);
    setPicked(next);
    setAnchor(threadId);
  };

  return {
    ids,
    toggle,
    clear: () => setPicked(new Set()),
    onRowClick: (event, threadId) => {
      if (event.shiftKey) {
        event.preventDefault();
        const from = anchor === null ? -1 : order.indexOf(anchor);
        const to = order.indexOf(threadId);
        if (from === -1) return toggle(threadId);
        setPicked(new Set([...ids, ...order.slice(Math.min(from, to), Math.max(from, to) + 1)]));
        return;
      }
      if (event.metaKey || event.ctrlKey || ids.size > 0) {
        event.preventDefault();
        toggle(threadId);
      }
    },
  };
}
