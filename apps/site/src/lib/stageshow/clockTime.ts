import type { MotionClock } from "@/lib/motion/clock";
import { Stopped } from "@/lib/stageshow/runner";

export const tweenOn = (
  clock: MotionClock,
  ms: number,
  frame: (t: number) => void,
  signal: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Stopped());
      return;
    }
    if (ms <= 0) {
      frame(1);
      resolve();
      return;
    }
    let elapsed = 0;
    let done = false;
    let unsubscribe: () => void = () => undefined;
    const finish = () => {
      done = true;
      unsubscribe();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new Stopped());
    };
    signal.addEventListener("abort", abort, { once: true });
    unsubscribe = clock.subscribe((_, delta) => {
      if (done) return;
      elapsed += delta * 1000;
      const t = Math.min(1, elapsed / ms);
      frame(t);
      if (t >= 1) {
        finish();
        resolve();
      }
    });
    if (done) unsubscribe();
  });

export const sleepOn = (clock: MotionClock, ms: number, signal: AbortSignal): Promise<void> =>
  tweenOn(clock, ms, () => undefined, signal);
