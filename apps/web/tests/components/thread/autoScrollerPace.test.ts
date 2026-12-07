import { describe, expect, test } from "bun:test";
import {
  MAX_FOLLOW_STEP_PX,
  type ScrollPace,
} from "../../../src/components/thread/autoScroller.ts";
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
  test.each(DISTANCES)(
    "a %ipx follow eases in from rest instead of starting at full speed",
    (px) => {
      const [first = 0, second = 0, third = 0] = trip(px, "follow").moves;

      expect(first).toBeLessThan(MAX_FOLLOW_STEP_PX / 3);
      expect(second).toBeGreaterThan(first);
      expect(third).toBeGreaterThan(second);
    },
  );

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

  test("a short follow lands within 0.22s and a long one keeps its full pace", () => {
    expect(trip(200, "follow").landMs).toBeLessThan(220);
    expect(trip(600, "follow").landMs).toBeLessThan(400);
    expect(trip(1_200, "follow").landMs).toBeLessThan(670);
  });

  test("the reader's own trip within reach keeps rows on screen under 40px a frame", () => {
    for (const px of DISTANCES) {
      const reach = trip(px, "reach");

      expect(Math.max(...reach.moves)).toBeLessThanOrEqual(MAX_FOLLOW_STEP_PX);
      expect(reach.landMs).toBeLessThanOrEqual(trip(px, "follow").landMs);
    }
  });

  test.each(DISTANCES)("a %ipx trip keeps the same pace at 60Hz and 120Hz", (px) => {
    for (const pace of ["follow", "reach"] as const) {
      const at60 = trip(px, pace);
      const at120 = trip(px, pace, FRAME_MS / 2);

      expect(Math.abs(at60.landMs - at120.landMs)).toBeLessThanOrEqual(FRAME_MS * 1.5);
      expect(Math.abs(Math.max(...at60.moves) - Math.max(...at120.moves))).toBeLessThan(2);
    }
  });

  test("a 120Hz follow never moves faster than a 60Hz follow step", () => {
    expect(Math.max(...trip(1_200, "follow", FRAME_MS / 2).moves)).toBeLessThanOrEqual(
      MAX_FOLLOW_STEP_PX,
    );
  });

  test("asking for the end mid-follow speeds the same run up without restarting from rest", () => {
    const follow = trip(5_400, "follow");
    const { box, scroller, clock, ends, play } = setupScroller(new FakeBox(5_800));
    scroller.toBottom(box, true);
    for (let frame = 0; frame < 6; frame += 1) clock.frame();
    const before = box.scrollTop;
    clock.frame();
    const lastFollowStep = box.scrollTop - before;

    scroller.toBottom(box, true, "reach");
    const moves = steps(play());

    expect(moves[0]).toBeGreaterThanOrEqual(lastFollowStep);
    expect(Math.max(...moves)).toBeGreaterThan(MAX_FOLLOW_STEP_PX);
    expect((7 + moves.length) * FRAME_MS).toBeLessThan(follow.landMs / 2);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });
});
