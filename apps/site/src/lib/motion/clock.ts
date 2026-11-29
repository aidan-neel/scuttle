export type ClockListener = (time: number, delta: number) => void;

export interface FrameScheduler {
  readonly request: (callback: (now: number) => void) => number;
  readonly cancel: (handle: number) => void;
}

export interface MotionClock {
  readonly subscribe: (listener: ClockListener) => () => void;
  readonly setStill: (still: boolean) => void;
  readonly isStill: () => boolean;
  readonly time: () => number;
}

const MAX_DELTA = 0.1;

export interface MotionPreferences {
  readonly paused: boolean;
  readonly reducedMotion: boolean;
}

export const isStill = ({ paused, reducedMotion }: MotionPreferences): boolean =>
  paused || reducedMotion;

export const createMotionClock = (
  scheduler: FrameScheduler,
  initiallyStill = false,
): MotionClock => {
  const listeners = new Set<ClockListener>();
  let still = initiallyStill;
  let elapsed = 0;
  let handle: number | null = null;
  let lastTick: number | null = null;

  const emit = (delta: number) => {
    for (const listener of listeners) {
      listener(elapsed, delta);
    }
  };

  const tick = (now: number) => {
    handle = scheduler.request(tick);
    const delta = lastTick === null ? 0 : Math.min((now - lastTick) / 1000, MAX_DELTA);
    lastTick = now;
    elapsed += delta;
    emit(delta);
  };

  const sync = () => {
    const shouldRun = !still && listeners.size > 0;
    if (shouldRun && handle === null) {
      lastTick = null;
      handle = scheduler.request(tick);
    } else if (!shouldRun && handle !== null) {
      scheduler.cancel(handle);
      handle = null;
    }
  };

  return {
    isStill: () => still,
    setStill: (next) => {
      if (next === still) {
        return;
      }
      still = next;
      sync();
      emit(0);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      listener(elapsed, 0);
      sync();
      return () => {
        listeners.delete(listener);
        sync();
      };
    },
    time: () => elapsed,
  };
};

export const browserScheduler: FrameScheduler = {
  cancel: (handle) => cancelAnimationFrame(handle),
  request: (callback) => requestAnimationFrame(callback),
};

export const throttle = (fps: number, listener: ClockListener): ClockListener => {
  const interval = 1 / Math.max(1, fps);
  let pending = 0;
  return (time, delta) => {
    if (delta === 0) {
      pending = 0;
      listener(time, 0);
      return;
    }
    pending += delta;
    if (pending + 0.002 >= interval) {
      const step = pending;
      pending = 0;
      listener(time, step);
    }
  };
};
