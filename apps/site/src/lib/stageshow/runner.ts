import { bezier, EASE } from "@/lib/stageshow/ease";
import { applyStep, CLICK_PRESS_MS, CLICK_RELEASE_MS } from "@/lib/stageshow/timeline";
import type { Point, Step, Target } from "@/lib/stageshow/timeline";

export class Stopped extends Error {
  constructor() {
    super("The story stopped.");
    this.name = "Stopped";
  }
}

export interface RunnerHost<S> {
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly tween: (ms: number, frame: (t: number) => void, signal: AbortSignal) => Promise<void>;
  readonly position: () => Point;
  readonly resolve: (target: Target) => Point;
  readonly place: (point: Point) => void;
  readonly press: (down: boolean) => void;
  readonly update: (next: (state: S) => S) => void;
  readonly mark: (beat: string) => void;
}

const travel = bezier(EASE.travel);

export const arcPoint = (from: Point, to: Point, t: number): Point => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const bend = Math.min(40, Math.hypot(dx, dy) * 0.08);
  const length = Math.hypot(dx, dy) || 1;
  const control = {
    x: (from.x + to.x) / 2 + (dy / length) * bend,
    y: (from.y + to.y) / 2 - (dx / length) * bend,
  };
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
};

const runStep = async <S>(step: Step<S>, host: RunnerHost<S>, signal: AbortSignal) => {
  switch (step.kind) {
    case "mark":
      host.mark(step.beat);
      return;
    case "set":
      host.update((state) => applyStep(state, step));
      return;
    case "wait":
      await host.sleep(step.ms, signal);
      return;
    case "move": {
      const from = host.position();
      const to = host.resolve(step.to);
      await host.tween(step.ms, (t) => host.place(arcPoint(from, to, travel(t))), signal);
      return;
    }
    case "click":
      host.press(true);
      await host.sleep(CLICK_PRESS_MS, signal);
      host.press(false);
      await host.sleep(CLICK_RELEASE_MS, signal);
      return;
    case "type":
      for (let typed = 1; typed <= step.text.length; typed += 1) {
        const text = step.text.slice(0, typed);
        host.update((state) => applyStep(state, { ...step, text }));
        await host.sleep(step.msPerChar, signal);
      }
      return;
  }
};

export const runSteps = async <S>(
  steps: readonly Step<S>[],
  host: RunnerHost<S>,
  signal: AbortSignal,
): Promise<void> => {
  for (const step of steps) {
    if (signal.aborted) throw new Stopped();
    await runStep(step, host, signal);
  }
};
