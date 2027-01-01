import { useState } from "react";
import type { InboxEntry } from "./inboxModel.ts";

interface Cursor {
  readonly id: string;
  readonly index: number;
  /** The entry took the place of one that just left, so a press may be meant for that one. */
  readonly slidIn: boolean;
}

/** Which decision is open. When one leaves the queue, the next takes its place. */
export function useDecisionQueue(entries: ReadonlyArray<InboxEntry>) {
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const found = cursor === null ? -1 : entries.findIndex(({ id }) => id === cursor.id);

  if (cursor !== null && found === -1) {
    const index = Math.min(cursor.index, entries.length - 1);
    const next = entries[index];
    setCursor(next === undefined ? null : { id: next.id, index, slidIn: true });
  } else if (cursor !== null && found !== cursor.index) {
    setCursor({ ...cursor, index: found });
  }

  const openAt = (index: number) => {
    const entry = entries[index];
    if (entry !== undefined) setCursor({ id: entry.id, index, slidIn: false });
  };

  return {
    index: found,
    entry: entries[found] ?? null,
    slidIn: cursor?.slidIn ?? false,
    open: (id: string) => openAt(entries.findIndex((entry) => entry.id === id)),
    step: (by: 1 | -1) => openAt(found + by),
    /** Opens the first decision, or walks on from the one that is open. */
    openNext: () => openAt((found + 1) % Math.max(entries.length, 1)),
    close: () => setCursor(null),
  };
}

export type DecisionQueue = ReturnType<typeof useDecisionQueue>;
