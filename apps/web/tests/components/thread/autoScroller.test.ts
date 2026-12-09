import { describe, expect, test } from "bun:test";
import {
  carriedGrowthPx,
  carriedScrollPx,
  followStepCapPx,
  isPacedGrowth,
  stepSpring,
} from "../../../src/components/thread/autoScroller.ts";
import { FakeBox, FRAME_MS, setupScroller, steps } from "../../support/scrollFrames.ts";

describe("stepSpring", () => {
  test("settles from rest without overshooting", () => {
    let spring = { offset: -400, velocity: 0 };
    for (let frame = 0; frame < 15; frame += 1) {
      spring = stepSpring(spring, FRAME_MS);
      expect(spring.offset).toBeLessThanOrEqual(0);
    }
    expect(Math.abs(spring.offset)).toBeLessThan(2);
  });

  test("stays stable when a frame runs long", () => {
    const spring = stepSpring({ offset: -400, velocity: 0 }, 500);
    expect(Math.abs(spring.offset)).toBeLessThan(1);
    expect(Math.abs(spring.velocity)).toBeLessThan(1);
  });
});

describe("makeAutoScroller", () => {
  test("lands at once without a run when motion is reduced", () => {
    const { box, scroller, ends, clock } = setupScroller(new FakeBox(1000));
    scroller.toBottom(box, false);
    expect(scroller.isActive()).toBe(false);
    expect(clock.idle).toBe(true);
    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("ends without a run when the box is already at the bottom", () => {
    const { box, scroller, ends } = setupScroller(new FakeBox(1000, 600));
    scroller.toBottom(box, true);
    expect(scroller.isActive()).toBe(false);
    expect(ends).toHaveLength(1);
  });

  test("eases to the new bottom over several frames instead of snapping", () => {
    const { box, scroller, ends, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    expect(box.scrollTop).toBe(600);

    const moves = steps(play());
    expect(moves.every((move) => move >= 0)).toBe(true);
    expect(moves.filter((move) => move > 0).length).toBeGreaterThan(4);
    expect(Math.max(...moves)).toBeLessThan(400 / 2);
    expect(moves.length * FRAME_MS).toBeLessThanOrEqual(220);
    expect(box.scrollTop).toBe(1000);
    expect(ends).toHaveLength(1);
  });

  test("the reader's own trip to a far end lands within 0.25s", () => {
    const { box, scroller, play } = setupScroller(new FakeBox(5_400, 0));
    scroller.toBottom(box, true, "reach");

    const frames = play().length - 1;

    expect(frames * FRAME_MS).toBeLessThan(250);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("extends one run while content keeps growing", () => {
    const { box, scroller, ends, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1100;
    scroller.toBottom(box, true);
    const tops = play((frame) => {
      if (frame > 10) return;
      box.scrollHeight += 40;
      scroller.toBottom(box, true);
    });

    expect(steps(tops).every((move) => move >= 0)).toBe(true);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test("keeps going from where layout moved the box up", () => {
    const { box, scroller, ends, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1600;
    scroller.toBottom(box, true);
    let shiftedTo = 0;
    let topAfterShift = 0;
    play((frame) => {
      if (frame === 4) {
        box.anchorBy(-12);
        shiftedTo = box.scrollTop;
      }
      if (frame === 5) topAfterShift = box.scrollTop;
    });

    expect(topAfterShift).toBeGreaterThan(shiftedTo);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test("keeps going from where a prepend correction moved the box", () => {
    const { box, scroller, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    const tops = play((frame) => {
      if (frame !== 3) return;
      box.scrollHeight += 800;
      box.anchorBy(800);
    });

    const moves = steps(tops).filter((move) => move < 700);
    expect(moves.every((move) => move >= 0)).toBe(true);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("a shift carries a running ease with its box, so the distance to the end holds", () => {
    const { box, scroller, ends, clock, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    clock.frame();
    clock.frame();
    const distance = box.bottom - box.scrollTop;

    box.scrollHeight += 60;
    scroller.shift(60);

    expect(box.bottom - box.scrollTop).toBe(distance);
    play();
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test("a shift after anchoring already carried the growth never pulls the view back up", () => {
    const { box, scroller, clock } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    clock.frame();
    box.scrollHeight += 60;
    box.anchorBy(90);
    const anchored = box.scrollTop;

    scroller.shift(60);

    expect(box.scrollTop).toBe(anchored);
  });

  test("a busy frame keeps pace with the time that passed instead of slowing the trip", () => {
    const steady = setupScroller(new FakeBox(2_000, 0));
    const busy = setupScroller(new FakeBox(2_000, 0));
    steady.scroller.toBottom(steady.box, true);
    busy.scroller.toBottom(busy.box, true);
    steady.clock.frame();
    busy.clock.frame();

    for (let frame = 0; frame < 2; frame += 1) steady.clock.frame();
    busy.clock.frame(2 * FRAME_MS);

    expect(busy.box.scrollTop).toBeCloseTo(steady.box.scrollTop, 5);
  });

  test("a 32ms frame mid-follow over a 3,000px gap keeps the follow's speed instead of cutting across", () => {
    const follow = setupScroller(new FakeBox(3_400, 0));
    const reach = setupScroller(new FakeBox(3_400, 0));
    follow.scroller.toBottom(follow.box, true, "follow");
    reach.scroller.toBottom(reach.box, true, "reach");
    follow.clock.frame();
    reach.clock.frame();
    const followFrom = follow.box.scrollTop;
    const reachFrom = reach.box.scrollTop;

    follow.clock.frame(32);
    reach.clock.frame(32);

    expect(follow.box.scrollTop - followFrom).toBeGreaterThan(0);
    expect(follow.box.scrollTop - followFrom).toBeCloseTo(followStepCapPx(32), 5);
    expect(followStepCapPx(32)).toBeCloseTo(448, 5);
    expect(reach.box.scrollTop - reachFrom).toBeGreaterThan(followStepCapPx(32));
    expect(steps(follow.play()).every((move) => move >= 0)).toBe(true);
    expect(follow.box.scrollTop).toBe(follow.box.bottom);
  });

  test("ignores sub-pixel zoom rounding noise while preserving real anchor moves", () => {
    const { box, scroller, clock } = setupScroller(new FakeBox(1_400, 0));
    scroller.toBottom(box, true);
    clock.frame();
    const first = box.scrollTop;
    box.anchorBy(0.35);
    clock.frame();
    const secondStep = box.scrollTop - first;

    const clean = setupScroller(new FakeBox(1_400, 0));
    clean.scroller.toBottom(clean.box, true);
    clean.clock.frame();
    const cleanFirst = clean.box.scrollTop;
    clean.clock.frame();
    const cleanSecondStep = clean.box.scrollTop - cleanFirst;

    expect(secondStep).toBeCloseTo(cleanSecondStep, 5);
  });

  test("a stalled frame counts as at most 34ms, so it never lands the whole trip in one jump", () => {
    const stalled = setupScroller(new FakeBox(20_000, 0));
    const capped = setupScroller(new FakeBox(20_000, 0));
    for (const run of [stalled, capped]) {
      run.scroller.toBottom(run.box, true);
      run.clock.frame();
    }

    stalled.clock.frame(500);
    capped.clock.frame(34);

    expect(stalled.box.scrollTop).toBeCloseTo(capped.box.scrollTop, 5);
    expect(stalled.box.scrollTop).toBeLessThan(stalled.box.bottom);
  });

  test("a follow keeps the same pace at 60Hz and 120Hz", () => {
    const at60 = setupScroller(new FakeBox(1_400, 0));
    const at120 = setupScroller(new FakeBox(1_400, 0), FRAME_MS / 2);
    at60.scroller.toBottom(at60.box, true);
    at120.scroller.toBottom(at120.box, true);

    const land60 = (at60.play().length - 1) * FRAME_MS;
    const land120 = ((at120.play().length - 1) * FRAME_MS) / 2;

    expect(Math.abs(land60 - land120)).toBeLessThanOrEqual(FRAME_MS * 1.5);
  });

  test("lands when content shrinks under a running scroll", () => {
    const { box, scroller, ends, play } = setupScroller(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    play((frame) => {
      if (frame === 3) box.shrink(400);
    });

    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("cancel stops the scroll where it is", () => {
    const { box, scroller, ends, clock } = setupScroller(new FakeBox(1000, 100));
    scroller.toBottom(box, true);
    clock.frame();
    const stoppedAt = box.scrollTop;
    scroller.cancel();
    clock.frame();
    expect(box.scrollTop).toBe(stoppedAt);
    expect(clock.idle).toBe(true);
    expect(ends).toEqual([]);
  });
});

describe("makeAutoScroller while pinned to a growing end", () => {
  /** A stream: content grows every frame, layout anchors the view down, an earlier block shrinks. */
  const stream = (frames: number) => {
    const { box, scroller, play } = setupScroller(new FakeBox(1_000, 600));
    let frame = 0;
    const grow = () => {
      frame += 1;
      if (frame > frames) return;
      box.scrollHeight += [12, 90, 0, 240, 30][frame % 5] ?? 0;
      if (frame % 7 === 0) box.anchorBy(45);
      if (frame % 11 === 0) box.shrink(20);
      scroller.toBottom(box, true);
    };
    grow();
    play(grow);

    return box;
  };

  test("never writes an offset above the one the view already has", () => {
    const box = stream(60);

    expect(box.writes.length).toBeGreaterThan(20);
    expect(box.writes.filter((write) => write.to < write.from)).toEqual([]);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("keeps where scroll anchoring moved the view instead of easing back down to it", () => {
    const { box, scroller, clock } = setupScroller(new FakeBox(1_000, 600));
    box.scrollHeight = 1_600;
    box.anchorBy(500);
    const anchored = box.scrollTop;

    scroller.toBottom(box, true);
    clock.frame();

    expect(box.writes.every((write) => write.to >= anchored)).toBe(true);
    expect(box.scrollTop).toBeGreaterThan(anchored);
  });

  test("moves on toward the end, never back, when an earlier block shrinks mid-ease", () => {
    const { box, scroller, clock, play } = setupScroller(new FakeBox(1_000, 600));
    box.scrollHeight = 2_000;
    scroller.toBottom(box, true);
    clock.frame();
    clock.frame();
    const before = box.scrollTop;

    box.shrink(40);
    clock.frame();

    expect(box.scrollTop).toBeGreaterThanOrEqual(before);
    play();
    expect(box.writes.filter((write) => write.to < write.from)).toEqual([]);
    expect(box.scrollTop).toBe(box.bottom);
  });
});

describe("carriedGrowthPx", () => {
  test("carries growth that continues a resize from the last frame past the resting step", () => {
    expect(carriedGrowthPx({ growthPx: 31, freedPx: 0, sinceResizeMs: 12, easing: false })).toBe(
      31,
    );
  });

  test("scales the carried step by the frames a slow frame took", () => {
    expect(carriedGrowthPx({ growthPx: 150, freedPx: 0, sinceResizeMs: 50, easing: false })).toBe(
      150,
    );
  });

  test("eases a pop that lands on a normal frame even while layout moves", () => {
    expect(carriedGrowthPx({ growthPx: 200, freedPx: 0, sinceResizeMs: 16, easing: false })).toBe(
      0,
    );
  });

  test("eases a big step out of a resting layout", () => {
    expect(carriedGrowthPx({ growthPx: 40, freedPx: 0, sinceResizeMs: 1_000, easing: false })).toBe(
      0,
    );
  });

  test("carries a small step out of a resting layout", () => {
    expect(
      carriedGrowthPx({
        growthPx: 20,
        freedPx: 0,
        sinceResizeMs: Number.POSITIVE_INFINITY,
        easing: false,
      }),
    ).toBe(20);
  });

  test("carries a bigger step while the view already eases", () => {
    expect(carriedGrowthPx({ growthPx: 60, freedPx: 0, sinceResizeMs: 1_000, easing: true })).toBe(
      60,
    );
  });

  test("carries growth that fills the room a shrinking dock freed in the same frame", () => {
    expect(
      carriedGrowthPx({ growthPx: 75, freedPx: 89, sinceResizeMs: 1_000, easing: false }),
    ).toBe(75);
  });

  test("eases growth past the room a dock freed when the rest is a pop", () => {
    expect(carriedGrowthPx({ growthPx: 200, freedPx: 40, sinceResizeMs: 16, easing: false })).toBe(
      0,
    );
  });

  test("never carries shrinking content", () => {
    expect(carriedGrowthPx({ growthPx: -30, freedPx: 0, sinceResizeMs: 16, easing: true })).toBe(0);
  });
});

describe("carriedScrollPx", () => {
  test("carries a dock's growth when the content above keeps its height", () => {
    expect(
      carriedScrollPx({ viewportShrinkPx: 52, growthPx: 0, sinceResizeMs: 16, easing: true }),
    ).toBe(52);
  });

  test("carries nothing when a reserve sized to the view shrinks with a growing dock", () => {
    expect(
      carriedScrollPx({ viewportShrinkPx: 112, growthPx: -112, sinceResizeMs: 16, easing: true }),
    ).toBe(0);
  });

  test("carries only the part of a dock's growth the content above didn't give back", () => {
    expect(
      carriedScrollPx({ viewportShrinkPx: 112, growthPx: -63, sinceResizeMs: 16, easing: true }),
    ).toBe(49);
  });

  test("leaves content that shrinks under a still view to layout", () => {
    expect(
      carriedScrollPx({ viewportShrinkPx: 0, growthPx: -80, sinceResizeMs: 16, easing: true }),
    ).toBe(0);
  });
});

describe("isPacedGrowth", () => {
  test("carries growth one frame of bounded engine steps can make", () => {
    expect(isPacedGrowth(32)).toBe(true);
    expect(isPacedGrowth(64)).toBe(true);
  });

  test("leaves an anchored turn's reserve that lands beside a step to the ease", () => {
    expect(isPacedGrowth(386)).toBe(false);
  });

  test("never carries a shrink or no change", () => {
    expect(isPacedGrowth(0)).toBe(false);
    expect(isPacedGrowth(-40)).toBe(false);
  });
});
