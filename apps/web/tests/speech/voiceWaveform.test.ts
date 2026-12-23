import { describe, expect, test } from "bun:test";
import {
  createWaveformMotion,
  WAVEFORM_REST,
  type WaveformFrames,
  waveformHeights,
} from "../../src/speech/voiceWaveform.ts";

const BARS = 21;
const CENTRE = 10;

describe("waveformHeights", () => {
  test("rests on a visible line in silence and before any level arrives", () => {
    const resting = Array.from({ length: BARS }, () => WAVEFORM_REST);

    expect(waveformHeights([], BARS)).toEqual(resting);
    expect(waveformHeights([0, 0, 0], BARS)).toEqual(resting);
  });

  test("mirrors around the centre, where the newest level sits", () => {
    const heights = waveformHeights([0, 0, 0, 0, 0.9], BARS);

    expect(heights).toEqual([...heights].reverse());
    expect(Math.max(...heights)).toBe(heights[CENTRE] ?? 0);
  });

  test("spreads one loud sample over its neighbours instead of spiking", () => {
    const heights = waveformHeights([0, 0, 0, 0, 0, 1, 0, 0, 0], BARS);
    const [before = 0, peak = 0, after = 0] = heights.slice(CENTRE + 2, CENTRE + 5);

    expect(peak).toBeLessThan(0.6);
    expect(before).toBeGreaterThan(WAVEFORM_REST);
    expect(after).toBeGreaterThan(WAVEFORM_REST);
  });

  test("never leaves the bar, however loud the input", () => {
    for (const height of waveformHeights(
      Array.from({ length: 40 }, () => 4),
      BARS,
    )) {
      expect(height).toBeGreaterThanOrEqual(WAVEFORM_REST);
      expect(height).toBeLessThanOrEqual(1);
    }
  });
});

describe("createWaveformMotion", () => {
  const manualFrames = () => {
    let now = 0;
    let pending: ((now: number) => void) | null = null;
    const frames: WaveformFrames = {
      now: () => now,
      request: (step) => {
        pending = step;
        return 1;
      },
      cancel: () => {
        pending = null;
      },
    };
    const run = (milliseconds = 16) => {
      const step = pending;
      pending = null;
      now += milliseconds;
      step?.(now);
      return step !== null;
    };
    return { frames, run };
  };

  const middle = (heights: ReadonlyArray<number>) => heights[Math.floor(BARS / 2)] ?? 0;

  test("rises faster than it falls and never overshoots", () => {
    const { frames, run } = manualFrames();
    const painted: Array<number> = [];
    const motion = createWaveformMotion(BARS, (heights) => painted.push(middle(heights)), frames);
    const loud = middle(waveformHeights([1, 1, 1], BARS));

    motion.follow([1, 1, 1]);
    run();
    const rise = (painted.at(-1) ?? 0) - WAVEFORM_REST;
    while (run()) expect(painted.at(-1)).toBeLessThanOrEqual(loud);
    motion.follow([0, 0, 0]);
    run();
    const fall = loud - (painted.at(-1) ?? 0);

    expect(rise).toBeGreaterThan(fall);
    expect(fall).toBeGreaterThan(0);
  });

  test("stops asking for frames once the bars arrive, and after it is stopped", () => {
    const { frames, run } = manualFrames();
    const motion = createWaveformMotion(BARS, () => undefined, frames);

    motion.follow([0.6]);
    let steps = 0;
    while (run() && steps < 1_000) steps += 1;
    expect(steps).toBeLessThan(200);

    motion.follow([1]);
    motion.stop();
    expect(run()).toBe(false);
  });

  test("a long pause between frames does not snap the bars to their target", () => {
    const { frames, run } = manualFrames();
    let height = 0;
    const motion = createWaveformMotion(BARS, (heights) => (height = middle(heights)), frames);

    motion.follow([1, 1, 1]);
    run(5_000);

    expect(height).toBeLessThan(middle(waveformHeights([1, 1, 1], BARS)) * 0.8);
  });
});
