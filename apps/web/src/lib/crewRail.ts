import { useSyncExternalStore } from "react";

const CREW_RAIL_KEY = "scuttle.crewRail.open";

const listeners = new Set<() => void>();

const readStored = (): boolean => {
  try {
    return window.localStorage.getItem(CREW_RAIL_KEY) === "1";
  } catch {
    return false;
  }
};

let open: boolean | null = null;

const isOpen = () => {
  open ??= typeof window === "undefined" ? false : readStored();
  return open;
};

export const setCrewRailOpen = (next: boolean) => {
  if (isOpen() === next) return;
  open = next;
  for (const listener of listeners) listener();
};

export const rememberCrewRailOpen = (next: boolean) => {
  try {
    window.localStorage.setItem(CREW_RAIL_KEY, next ? "1" : "0");
  } catch {
    // Storage can be unavailable; the choice still holds for this session.
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useCrewRailOpen(): boolean {
  return useSyncExternalStore(subscribe, isOpen, () => false);
}
