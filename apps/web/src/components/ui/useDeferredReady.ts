import { useEffect, useState } from "react";

const FALLBACK_DELAY_MS = 400;
const IDLE_TIMEOUT_MS = 2_000;

/**
 * Flips to `true` after the first paint once the main thread is idle (or after a short fallback),
 * for work that should stay off the startup path. Once ready it stays ready.
 */
export function useDeferredReady(enabled = true): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled || ready) return;
    let idle: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const frame = requestAnimationFrame(() => {
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(() => setReady(true), { timeout: IDLE_TIMEOUT_MS });
      } else {
        timer = setTimeout(() => setReady(true), FALLBACK_DELAY_MS);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle !== null) window.cancelIdleCallback(idle);
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, ready]);

  return enabled && ready;
}
