import { useEffect, useEffectEvent } from "react";

const listeners = new Set<() => void>();
let requestedThreadId: string | null = null;

/** Opens the design canvas beside a thread, now or as soon as its page mounts. */
export const requestDesignPane = (threadId: string): void => {
  requestedThreadId = threadId;
  for (const listener of listeners) listener();
};

export function useDesignPaneRequest(threadId: string, open: () => void): void {
  const answer = useEffectEvent(() => {
    if (requestedThreadId !== threadId) return;
    requestedThreadId = null;
    open();
  });

  useEffect(() => {
    const listener = () => answer();
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, [threadId]);
}
