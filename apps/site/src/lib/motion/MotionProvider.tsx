import { MotionConfig } from "motion/react";
import { createContext, use, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { browserScheduler, createMotionClock, isStill } from "@/lib/motion/clock";
import type { ClockListener, MotionClock } from "@/lib/motion/clock";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const subscribeToReducedMotion = (onChange: () => void) => {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export const usePrefersReducedMotion = (): boolean =>
  useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );

interface MotionContextValue {
  readonly clock: MotionClock;
  readonly paused: boolean;
  readonly reducedMotion: boolean;
  readonly still: boolean;
  readonly togglePaused: () => void;
}

const MotionContext = createContext<MotionContextValue | null>(null);

export const MotionProvider = ({ children }: { readonly children: ReactNode }) => {
  const reducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);
  const still = isStill({ paused, reducedMotion });
  const [clock] = useState(() => createMotionClock(browserScheduler, still));

  useEffect(() => {
    clock.setStill(still);
    document.documentElement.dataset["motion"] = still ? "still" : "live";
  }, [clock, still]);

  const value: MotionContextValue = {
    clock,
    paused,
    reducedMotion,
    still,
    togglePaused: () => setPaused((current) => !current),
  };

  return (
    <MotionContext value={value}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </MotionContext>
  );
};

export const useMotion = (): MotionContextValue => {
  const value = use(MotionContext);
  if (!value) {
    throw new Error("useMotion needs a <MotionProvider> above it in the tree.");
  }
  return value;
};

export const useClock = (listener: ClockListener): void => {
  const { clock } = useMotion();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => clock.subscribe((time, delta) => latest.current(time, delta)), [clock]);
};
