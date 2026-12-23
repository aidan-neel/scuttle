import { useRef } from "react";
import { focusLeft } from "./editorReturnFocus.ts";
import type { OpenerReturnFocus } from "./openerReturnFocus.ts";

type FocusTarget = HTMLElement | null | undefined | (() => HTMLElement | null | undefined);

const resolveTarget = (target: FocusTarget): HTMLElement | null | undefined =>
  typeof target === "function" ? target() : target;

const canTakeFocus = (target: HTMLElement | null | undefined): target is HTMLElement =>
  target?.isConnected === true && target.closest("[inert]") === null;

// The row after the removed one, then the row before it, read while the removed row is mounted.
export const removalNeighbors = <T>(
  items: ReadonlyArray<T>,
  isRemoved: (item: T) => boolean,
): ReadonlyArray<T> => {
  const index = items.findIndex(isRemoved);
  if (index === -1) return [];

  return [items[index + 1], items[index - 1]].filter((item): item is T => item !== undefined);
};

export const focusFirstAvailable = (targets: ReadonlyArray<FocusTarget>) => {
  targets.map(resolveTarget).find(canTakeFocus)?.focus();
};

// A confirmed removal unmounts the row its dialog would hand focus back to, which drops focus to
// <body>. After a removal succeeds, callers name where focus goes instead, in order of preference.
export function useRemovalFocus() {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const targetsRef = useRef<ReadonlyArray<FocusTarget>>([]);

  const afterRemoval = (targets: ReadonlyArray<FocusTarget>) => {
    targetsRef.current = targets;
  };

  const finalFocus = () => {
    const targets = targetsRef.current;
    targetsRef.current = [];
    if (focusLeft(popupRef.current)) return false;

    return targets.map(resolveTarget).find(canTakeFocus) ?? true;
  };

  const returnFocus: OpenerReturnFocus = { popupRef, finalFocus };

  return { afterRemoval, returnFocus };
}
