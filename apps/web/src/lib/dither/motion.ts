"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const subscribeToReducedMotion = (onChange: () => void) => {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** Whether the visitor asked for reduced motion. `false` on the server. */
export const usePrefersReducedMotion = (): boolean =>
  useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );

const subscribeToVisibility = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};

/** Whether the tab is visible. `true` on the server. */
export const useDocumentVisible = (): boolean =>
  useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );

const subscribeToWindowFocus = (onChange: () => void) => {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
};

/** Whether the window has focus. `true` on the server. */
const useWindowFocused = (): boolean =>
  useSyncExternalStore(
    subscribeToWindowFocus,
    () => document.hasFocus(),
    () => true,
  );

/**
 * Whether the element is on screen, or within `rootMargin` of it.
 * `false` until the first observation.
 */
export const useInView = (
  ref: RefObject<Element | null>,
  { rootMargin = "120px" }: { rootMargin?: string } = {},
): boolean => {
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry?.isIntersecting ?? false),
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, rootMargin]);

  return inView;
};

/**
 * `running`: drawing every frame. `paused`: offscreen, the tab is hidden, or
 * the window lost focus.
 * `static`: motion is off (reduced motion or `enabled: false`), so the
 * callback ran once for a still frame.
 */
export type FrameLoopState = "running" | "paused" | "static";

/**
 * Called once per drawn frame with the seconds of motion so far (frozen
 * while paused) and the seconds since the previous frame (at most 0.1).
 * For the still frame drawn when motion is off, `delta` is 0 and `time` is
 * `stillTime`.
 */
export type FrameLoopCallback = (time: number, delta: number) => void;

export interface FrameLoopOptions {
  /** Pause while this element is offscreen. Omit to ignore visibility. */
  target?: RefObject<Element | null>;
  /** `false` holds a still frame, as reduced motion does. Default `true`. */
  enabled?: boolean;
  /** Frame rate cap. Default 30, which keeps slow drifts smooth. */
  fps?: number;
  /** The `time` passed for the still frame. Default 0. */
  stillTime?: number;
  /**
   * Settle to a static frame after this many milliseconds without pointer or keyboard activity.
   * Default 15 seconds; `0` keeps animating while visible.
   */
  idleTimeoutMs?: number;
}

const NO_TARGET: RefObject<Element | null> = { current: null };

// One long frame (a tab switch, a debugger) must not jump the motion.
const MAX_DELTA = 0.1;
const DEFAULT_IDLE_TIMEOUT_MS = 15_000;
const ACTIVITY_THROTTLE_MS = 250;
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/**
 * A capped-rate loop that runs only when it can be seen. It pauses offscreen,
 * in hidden tabs and in unfocused windows, and settles to a static frame after
 * a period without interaction. Between draws it waits with a timer, only
 * waking requestAnimationFrame for the draw tick itself. Under reduced motion
 * (or `enabled: false`) it calls `callback` once with `stillTime` instead.
 * Returns the loop state, which changes rarely, never per frame.
 */
export const useFrameLoop = (
  callback: FrameLoopCallback,
  {
    target,
    enabled = true,
    fps = 30,
    stillTime = 0,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  }: FrameLoopOptions = {},
): FrameLoopState => {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });

  const reducedMotion = usePrefersReducedMotion();
  const visible = useDocumentVisible();
  const focused = useWindowFocused();
  const inView = useInView(target ?? NO_TARGET);
  const onScreen = target ? inView : true;

  const motionOff = reducedMotion || !enabled;
  const isRunning = !motionOff && visible && focused && onScreen;
  const timeRef = useRef(0);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (motionOff || !isRunning || idleTimeoutMs <= 0) {
      setSettled(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idle = false;
    let lastReset = Number.NEGATIVE_INFINITY;
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        idle = true;
        setSettled(true);
      }, idleTimeoutMs);
    };
    const onActivity = () => {
      const now = performance.now();
      if (!idle && now - lastReset < ACTIVITY_THROTTLE_MS) return;
      lastReset = now;
      if (idle) {
        idle = false;
        setSettled(false);
      }
      arm();
    };
    arm();
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, onActivity, { passive: true });
    }
    return () => {
      if (timer !== null) clearTimeout(timer);
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, onActivity);
      }
    };
  }, [motionOff, isRunning, idleTimeoutMs]);

  useEffect(() => {
    if (motionOff) {
      callbackRef.current(stillTime, 0);
      return;
    }
    if (!isRunning || settled) {
      return;
    }
    const interval = 1000 / Math.max(1, fps);
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let lastDraw = performance.now();
    const schedule = () => {
      const wait = interval - (performance.now() - lastDraw);
      // A draw already due skips the timer; otherwise sleep until the next frame is due so a
      // low cap never keeps a requestAnimationFrame chain running at display refresh rate.
      if (wait <= 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        if (!cancelled) frame = requestAnimationFrame(tick);
      }, wait);
    };
    const tick = () => {
      frame = 0;
      if (cancelled) return;
      const now = performance.now();
      const sinceDraw = Math.min(Math.max((now - lastDraw) / 1000, 0), MAX_DELTA);
      lastDraw = now;
      timeRef.current += sinceDraw;
      callbackRef.current(timeRef.current, sinceDraw);
      schedule();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (frame !== 0) cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
    };
  }, [motionOff, isRunning, settled, fps, stillTime]);

  if (motionOff) {
    return "static";
  }
  if (!isRunning) {
    return "paused";
  }
  return settled ? "static" : "running";
};
