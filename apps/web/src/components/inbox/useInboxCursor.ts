import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { InboxEntry } from "./inboxModel.ts";

/** A row that slides under the cursor can't take a verdict meant for the one that left. */
export const VERDICT_ARM_MS = 400;

const rowOf = (list: HTMLElement | null, id: string): HTMLElement | null =>
  list?.querySelector<HTMLElement>(`[data-inbox-row="${CSS.escape(id)}"]`) ?? null;

interface CursorOptions {
  readonly list: RefObject<HTMLElement | null>;
  readonly entries: ReadonlyArray<InboxEntry>;
  /** Where focus goes once the last row is answered. */
  readonly onEmptied: () => void;
}

/** Keeps the keyboard in place while rows leave from under it. */
export function useInboxCursor({ list, entries, onEmptied }: CursorOptions) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const indexRef = useRef(0);
  /** Set as a key answers a row; a pointer verdict leaves focus alone, so typing reaches the composer. */
  const follow = useRef(false);
  const armedAt = useRef(0);
  const ids = entries.map((entry) => entry.id);
  const index = cursor === null ? -1 : ids.indexOf(cursor);
  const current = index === -1 ? (ids[0] ?? null) : cursor;

  const moveTo = (id: string) => {
    setCursor(id);
    const row = rowOf(list.current, id);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const step = (by: 1 | -1) => {
    const from = index === -1 ? 0 : index;
    const next = ids[Math.min(Math.max(from + by, 0), ids.length - 1)];
    if (next !== undefined) moveTo(next);
  };

  const wrapToNext = () => {
    const next = ids[focused ? (Math.max(index, 0) + 1) % ids.length : 0];
    if (next !== undefined) moveTo(next);
  };

  useLayoutEffect(() => {
    if (cursor === null) return;
    if (index !== -1) {
      indexRef.current = index;
      return;
    }
    if (!follow.current) {
      setCursor(null);
      return;
    }
    const next = ids[Math.min(indexRef.current, ids.length - 1)];
    if (next === undefined) {
      follow.current = false;
      setCursor(null);
      onEmptied();
      return;
    }
    armedAt.current = performance.now() + VERDICT_ARM_MS;
    moveTo(next);
  });

  return {
    current,
    focused,
    setFocused,
    setCursor,
    moveTo,
    step,
    wrapToNext,
    followRemoval: (byKey: boolean) => {
      follow.current = byKey;
    },
    isArmed: () => performance.now() >= armedAt.current,
  };
}
