import { useEffect, useEffectEvent } from "react";

const listeners = new Set<() => void>();
let requested = false;

/** Asks Home for the next item that needs the reader. A Home that is still opening answers on mount. */
export const requestNeedsYouJump = (): void => {
  requested = true;
  for (const listener of listeners) listener();
};

export function useNeedsYouJump(jump: () => void): void {
  const answer = useEffectEvent(() => {
    if (!requested) return;
    requested = false;
    jump();
  });

  useEffect(() => {
    const listener = () => answer();
    listeners.add(listener);
    // Home's composer takes focus as it opens, so the jump waits a frame and lands after it.
    const frame = requestAnimationFrame(listener);
    return () => {
      listeners.delete(listener);
      cancelAnimationFrame(frame);
    };
  }, []);
}
