import type { KeyboardEvent } from "react";

const ENABLED_ITEMS = "[data-roving-item]:not(:disabled)";

type Move = (current: number, count: number) => number;

const MOVES: Partial<Record<string, Move>> = {
  Home: () => 0,
  End: (_current, count) => count - 1,
  ArrowDown: (current, count) => (current + 1) % count,
  ArrowUp: (current, count) => (current < 0 ? count - 1 : (current - 1 + count) % count),
};

/** `current` is -1 when no item has focus. Returns null for keys that do not move focus. */
export const rovingIndex = (key: string, current: number, count: number): number | null => {
  const move = MOVES[key];
  return move === undefined || count === 0 ? null : move(current, count);
};

/**
 * Moves focus between the container's enabled `data-roving-item` elements. Keys pressed in a
 * field, or bubbling up from a portaled dialog, are left alone.
 */
export const moveRovingFocus = (event: KeyboardEvent<HTMLElement>) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const container = event.currentTarget;
  const items = [...container.querySelectorAll<HTMLElement>(ENABLED_ITEMS)];
  const current = items.findIndex((item) => item === event.target);
  if (current < 0 && event.target !== container) return;

  const next = rovingIndex(event.key, current, items.length);
  if (next === null) return;

  event.preventDefault();
  items[next]?.focus();
};
