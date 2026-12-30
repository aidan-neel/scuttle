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

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;

/**
 * One clock, once a second by default, shared by every visible timer on it. It runs only while a
 * timer is mounted and the page is visible, so a settled screen schedules nothing.
 */
export const createLiveClock = (
  host: ClockHost = browserHost,
  periodMs: number = SECOND_MS,
): LiveClock => {
  const floorPeriod = (ms: number) => ms - (ms % periodMs);
  const listeners = new Set<() => void>();
  let current = floorPeriod(host.now());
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
    timer = setTimeout(tick, periodMs - (current % periodMs) + 8);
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
    now: () => (timer === null ? floorPeriod(host.now()) : current),
    subscribe,
    running: () => timer !== null,
  };
};

export const liveClock = createLiveClock();

const minuteClock = createLiveClock(browserHost, MINUTE_MS);

const noSubscription = () => () => undefined;

export function useLiveNow(active: boolean): number {
  return useSyncExternalStore(
    active ? liveClock.subscribe : noSubscription,
    liveClock.now,
    liveClock.now,
  );
}

/** The time to the minute, for ages such as `4m` that stay on screen. */
export function useMinuteNow(): number {
  return useSyncExternalStore(minuteClock.subscribe, minuteClock.now, minuteClock.now);
}
