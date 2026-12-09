import { describe, expect, test } from "bun:test";
import { followStepCapPx, type ScrollPace } from "../../../src/components/thread/autoScroller.ts";
import { FakeBox, FRAME_MS, setupScroller, steps } from "../../support/scrollFrames.ts";

const DISTANCES = [200, 600, 1_200] as const;

/** Plays a whole trip of `distancePx` and returns its steps scaled to one 60Hz frame. */
const trip = (distancePx: number, pace: ScrollPace, frameMs = FRAME_MS) => {
  const { box, scroller, play, ends } = setupScroller(new FakeBox(400 + distancePx), frameMs);
  scroller.toBottom(box, true, pace);
  const moves = steps(play()).map((move) => (move * FRAME_MS) / frameMs);

  return { box, ends, moves, landMs: moves.length * frameMs };
};

describe("auto-scroll pace", () => {
  test.each(DISTANCES)("a %ipx follow starts gently and accelerates to its peak", (px) => {
    const { moves } = trip(px, "follow");
    const [first = 0, second = 0] = moves;
    const peak = moves.indexOf(Math.max(...moves));

    expect(first).toBeLessThan(px / 3);
    expect(second).toBeGreaterThan(first);
    expect(peak).toBeGreaterThanOrEqual(1);
    expect(moves.slice(0, peak + 1).every((move, i) => move >= (moves[i - 1] ?? 0))).toBe(true);
  });

  test.each(DISTANCES)("a %ipx follow slows into its landing without a sudden stop", (px) => {
    const { moves, box, ends } = trip(px, "follow");
    const peak = moves.indexOf(Math.max(...moves));
    const landing = moves.slice(peak, -1);

    expect(landing.every((move, i) => move <= (landing[i - 1] ?? move))).toBe(true);
    expect(moves.at(-2)).toBeLessThan(2);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test.each(DISTANCES)("a %ipx trip never moves up or past the end", (px) => {
    for (const pace of ["follow", "reach"] as const) {
      const { moves, box } = trip(px, pace);

      expect(moves.every((move) => move >= 0)).toBe(true);
      expect(moves.reduce((sum, move) => sum + move, 0)).toBeCloseTo(px, 5);
      expect(box.scrollTop).toBe(box.bottom);
    }
  });

  test("a very long follow cruises at its speed ceiling, never a slow crawl", () => {
    const short = Math.max(...trip(200, "follow").moves);
    const long = Math.max(...trip(3_000, "follow").moves);

    expect(long).toBeGreaterThan(short);
    expect(long).toBeCloseTo(followStepCapPx(FRAME_MS), 5);
  });

  test.each([
    [200, 210],
    [600, 230],
    [1_200, 260],
  ])("a %ipx follow lands within %ims", (px, withinMs) => {
    expect(trip(px, "follow").landMs).toBeLessThanOrEqual(withinMs);
  });

  test.each(DISTANCES)("a %ipx follow never exceeds its speed ceiling per 60Hz frame", (px) => {
    const ceiling = followStepCapPx(FRAME_MS) + 0.01;
    for (const frameMs of [FRAME_MS, 32]) {
      const fastest = Math.max(...trip(px, "follow", frameMs).moves);

      expect(fastest).toBeLessThanOrEqual(ceiling);
    }
  });

  test.each(DISTANCES)("the reader's own %ipx trip lands no later than a follow", (px) => {
    expect(trip(px, "reach").landMs).toBeLessThanOrEqual(trip(px, "follow").landMs);
  });

  test.each(DISTANCES)("a %ipx trip keeps the same pace at 60Hz and 120Hz", (px) => {
    for (const pace of ["follow", "reach"] as const) {
      const at60 = trip(px, pace);
      const at120 = trip(px, pace, FRAME_MS / 2);
      const travelled = (moves: ReadonlyArray<number>, frames: number, scale: number) =>
        moves.slice(0, frames).reduce((sum, move) => sum + move / scale, 0);

      expect(Math.abs(at60.landMs - at120.landMs)).toBeLessThanOrEqual(FRAME_MS * 1.5);
      for (const frame of [1, 2, 3, 4]) {
        const gap = travelled(at60.moves, frame, 1) - travelled(at120.moves, frame * 2, 2);
        expect(Math.abs(gap)).toBeLessThan(px * 0.25);
      }
    }
  });

  test("asking for the end mid-follow keeps the same run's speed instead of restarting from rest", () => {
    const { box, scroller, clock, ends, play } = setupScroller(new FakeBox(5_800));
    scroller.toBottom(box, true);
    clock.frame();
    const before = box.scrollTop;
    clock.frame();
    const lastFollowStep = box.scrollTop - before;

    scroller.toBottom(box, true, "reach");
    const moves = steps(play());

    expect(moves[0]).toBeGreaterThanOrEqual(lastFollowStep * 0.5);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });
});
