import { useSyncExternalStore } from "react";

const storageKey = (threadId: string) => `scuttle.captain-pane.${threadId}`;

const states = new Map<string, boolean>();
const listeners = new Set<() => void>();

const read = (threadId: string): boolean => {
  const known = states.get(threadId);
  if (known !== undefined) return known;
  let open = false;
  try {
    open = localStorage.getItem(storageKey(threadId)) === "open";
  } catch {
    open = false;
  }
  states.set(threadId, open);
  return open;
};

const write = (threadId: string, open: boolean) => {
  if (read(threadId) === open) return;
  states.set(threadId, open);
  try {
    if (open) localStorage.setItem(storageKey(threadId), "open");
    else localStorage.removeItem(storageKey(threadId));
  } catch {
    // The in-memory copy still holds the change.
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether each thread shows its right pane. */
export function usePaneOpen(threadId: string) {
  const open = useSyncExternalStore(
    subscribe,
    () => read(threadId),
    () => false,
  );
  return { open, setOpen: (next: boolean) => write(threadId, next) };
}
