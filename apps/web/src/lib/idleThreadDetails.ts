import type { WorkspaceStore } from "./workspaceStore.ts";

export const THREAD_DETAILS_IDLE_MS = 5 * 60_000;

/** Drops the threads kept for quick switching once nobody has switched or loaded one for `idleMs`. */
export const dropIdleThreadDetails = (
  store: WorkspaceStore,
  idleMs = THREAD_DETAILS_IDLE_MS,
): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active: string | null = null;
  let count = 0;

  const changed = () => {
    const { activeThreadId, threadDetails } = store.getState();
    const loaded = Object.keys(threadDetails).length;
    if (activeThreadId === active && loaded === count) return;
    const grew = loaded > count;
    const switched = activeThreadId !== active;
    active = activeThreadId;
    count = loaded;
    if (!grew && !switched) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      store.dispatch({ kind: "threadsIdled" });
    }, idleMs);
  };

  changed();
  const unsubscribe = store.subscribe(changed);
  return () => {
    unsubscribe();
    if (timer !== null) clearTimeout(timer);
  };
};
