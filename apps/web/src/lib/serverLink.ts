import { useSyncExternalStore } from "react";

/** A reconnect inside this window is a blip, not an outage, so faces never flash offline. */
export const OFFLINE_AFTER_MS = 2_500;

type SetTimer = (run: () => void, ms: number) => () => void;

export interface ServerLink {
  readonly isOnline: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly opened: () => void;
  readonly closed: () => void;
}

export const createServerLink = (setTimer: SetTimer): ServerLink => {
  let online = true;
  let cancel: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: boolean) => {
    if (next === online) return;
    online = next;
    for (const listener of listeners) listener();
  };

  return {
    isOnline: () => online,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    opened: () => {
      cancel?.();
      cancel = null;
      set(true);
    },
    closed: () => {
      if (cancel !== null) return;
      cancel = setTimer(() => {
        cancel = null;
        set(false);
      }, OFFLINE_AFTER_MS);
    },
  };
};

export const serverLink = createServerLink((run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
});

export const useServerOnline = (): boolean =>
  useSyncExternalStore(serverLink.subscribe, serverLink.isOnline, () => true);
