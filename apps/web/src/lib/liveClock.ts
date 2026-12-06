import { useSyncExternalStore } from "react";

export interface LiveClock {
  readonly now: () => number;
  readonly subscribe: (listener: () => void) => () => void;
  readonly running: () => boolean;
}

interface ClockHost {
  readonly now: () => number;
  readonly hidden: () => boolean;
  readonly onVisibilityChange: (listener: () => void) => () => void;
}

const browserHost: ClockHost = {
  now: Date.now,
  hidden: () => typeof document !== "undefined" && document.hidden,
  onVisibilityChange: (listener) => {
    if (typeof document === "undefined") return () => undefined;
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

const floorSecond = (ms: number) => ms - (ms % 1000);

/**
 * One once-a-second clock shared by every visible live timer. It runs only while a timer is
 * mounted and the page is visible, so a settled screen schedules nothing.
 */
export const createLiveClock = (host: ClockHost = browserHost): LiveClock => {
  const listeners = new Set<() => void>();
  let current = floorSecond(host.now());
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopWatchingVisibility: (() => void) | null = null;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const stopTimer = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  const tick = () => {
    current = host.now();
    notify();
    timer = setTimeout(tick, 1000 - (current % 1000) + 8);
  };

  const resume = () => {
    stopTimer();
    if (listeners.size === 0 || host.hidden()) return;
    tick();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      stopWatchingVisibility = host.onVisibilityChange(resume);
      resume();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      stopTimer();
      stopWatchingVisibility?.();
      stopWatchingVisibility = null;
    };
  };

  return {
    now: () => (timer === null ? floorSecond(host.now()) : current),
    subscribe,
    running: () => timer !== null,
  };
};

export const liveClock = createLiveClock();

const noSubscription = () => () => undefined;

export function useLiveNow(active: boolean): number {
  return useSyncExternalStore(
    active ? liveClock.subscribe : noSubscription,
    liveClock.now,
    liveClock.now,
  );
}
