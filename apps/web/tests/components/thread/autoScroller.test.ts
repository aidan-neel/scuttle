import { describe, expect, test } from "bun:test";
import {
  carriedGrowthPx,
  carriedScrollPx,
  type FrameClock,
  isPacedGrowth,
  MAX_FOLLOW_STEP_PX,
  MAX_PINNED_STEP_PX,
  makeAutoScroller,
  type ScrollBox,
  stepSpring,
} from "../../../src/components/thread/autoScroller.ts";

const FRAME_MS = 1000 / 60;
const VIEWPORT_PX = 400;

class FakeBox implements ScrollBox {
  scrollHeight: number;
  readonly clientHeight = VIEWPORT_PX;
  #scrollTop = 0;

  constructor(scrollHeight: number, scrollTop = 0) {
    this.scrollHeight = scrollHeight;
    this.scrollTop = scrollTop;
  }

  get scrollTop() {
    return this.#scrollTop;
  }

  set scrollTop(value: number) {
    this.#scrollTop = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
  }

  get bottom() {
    return this.scrollHeight - this.clientHeight;
  }
}

class FakeClock implements FrameClock {
  #now = 0;
  #nextId = 1;
  readonly #pending = new Map<number, (nowMs: number, frameMs: number) => void>();

  readonly request = (callback: (nowMs: number, frameMs: number) => void) => {
    const id = this.#nextId++;
    this.#pending.set(id, callback);
    return id;
  };

  readonly cancel = (id: number) => {
    this.#pending.delete(id);
  };

  get idle() {
    return this.#pending.size === 0;
  }

  frame(ms = FRAME_MS) {
    this.#now += ms;
    const callbacks = [...this.#pending.values()];
    this.#pending.clear();
    for (const callback of callbacks) callback(this.#now, this.#now);
  }

  get now() {
    return this.#now;
  }
}

const setup = (box: FakeBox) => {
  const clock = new FakeClock();
  const ends: ScrollBox[] = [];
  const scroller = makeAutoScroller((el) => ends.push(el), clock);

  /** Runs frames until the scroll settles and returns the scroll offset after each one. */
  const play = (onFrame: (frame: number) => void = () => {}) => {
    const tops = [box.scrollTop];
    for (let frame = 1; !clock.idle; frame += 1) {
      if (frame > 120) throw new Error("The scroll never settled");
      clock.frame();
      onFrame(frame);
      tops.push(box.scrollTop);
    }
    return tops;
  };

  return { box, clock, scroller, ends, play };
};

const steps = (tops: ReadonlyArray<number>) => tops.slice(1).map((top, i) => top - (tops[i] ?? 0));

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
    const { box, scroller, ends, clock } = setup(new FakeBox(1000));
    scroller.toBottom(box, false);
    expect(scroller.isActive()).toBe(false);
    expect(clock.idle).toBe(true);
    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("ends without a run when the box is already at the bottom", () => {
    const { box, scroller, ends } = setup(new FakeBox(1000, 600));
    scroller.toBottom(box, true);
    expect(scroller.isActive()).toBe(false);
    expect(ends).toHaveLength(1);
  });

  test("eases to the new bottom over several frames instead of snapping", () => {
    const { box, scroller, ends, play } = setup(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    expect(box.scrollTop).toBe(600);

    const moves = steps(play());
    expect(moves.every((move) => move >= 0)).toBe(true);
    expect(moves.filter((move) => move > 0).length).toBeGreaterThan(6);
    expect(Math.max(...moves)).toBeLessThanOrEqual(MAX_FOLLOW_STEP_PX);
    expect(moves.length * FRAME_MS).toBeLessThan(400);
    expect(box.scrollTop).toBe(1000);
    expect(ends).toHaveLength(1);
  });

  test("the reader's own trip to a far end still lands within 0.6s", () => {
    const { box, scroller, play } = setup(new FakeBox(5_400, 0));
    scroller.toBottom(box, true, "reach");

    const frames = play().length - 1;

    expect(frames * FRAME_MS).toBeLessThan(600);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("a pinned follow to a far end never moves the view faster than a pinned step", () => {
    const { box, scroller, play } = setup(new FakeBox(1_400, 0));
    scroller.toBottom(box, true);

    const moves = steps(play());

    expect(Math.max(...moves)).toBeLessThanOrEqual(MAX_PINNED_STEP_PX);
    expect(MAX_PINNED_STEP_PX).toBeLessThan(40);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("extends one run while content keeps growing", () => {
    const { box, scroller, ends, play } = setup(new FakeBox(1000, 600));
    box.scrollHeight = 1100;
    scroller.toBottom(box, true);
    const tops = play((frame) => {
      if (frame > 10) return;
      box.scrollHeight += 40;
      scroller.toBottom(box, true);
    });

    expect(steps(tops).every((move) => move >= 0 && move < 60)).toBe(true);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test("keeps going from where layout moved the box up", () => {
    const { box, scroller, ends, play } = setup(new FakeBox(1000, 600));
    box.scrollHeight = 1600;
    scroller.toBottom(box, true);
    let shiftedTo = 0;
    let topAfterShift = 0;
    play((frame) => {
      if (frame === 4) {
        box.scrollTop -= 12;
        shiftedTo = box.scrollTop;
      }
      if (frame === 5) topAfterShift = box.scrollTop;
    });

    expect(topAfterShift).toBeGreaterThan(shiftedTo);
    expect(topAfterShift - shiftedTo).toBeLessThan(150);
    expect(box.scrollTop).toBe(box.bottom);
    expect(ends).toHaveLength(1);
  });

  test("keeps going from where a prepend correction moved the box", () => {
    const { box, scroller, play } = setup(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    const tops = play((frame) => {
      if (frame !== 3) return;
      box.scrollHeight += 800;
      box.scrollTop += 800;
    });

    const moves = steps(tops).filter((move) => move < 700);
    expect(moves.every((move) => move >= 0)).toBe(true);
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("a shift carries a running ease with its box, so the distance to the end holds", () => {
    const { box, scroller, ends, clock, play } = setup(new FakeBox(1000, 600));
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

  test("a shift spends the frame's step, so the view never moves faster than one follow step", () => {
    const { box, scroller, clock, play } = setup(new FakeBox(1000, 0));
    box.scrollHeight = 900;
    scroller.toBottom(box, true);
    clock.frame();
    clock.frame();
    const before = box.scrollTop;

    box.scrollHeight += 24;
    scroller.shift(24);
    clock.frame();

    expect(box.scrollTop - before).toBeLessThanOrEqual(MAX_FOLLOW_STEP_PX);
    play();
    expect(box.scrollTop).toBe(box.bottom);
  });

  test("a frame that runs long takes one step instead of catching up in a jump", () => {
    const { box, scroller, clock } = setup(new FakeBox(1000, 0));
    box.scrollHeight = 900;
    scroller.toBottom(box, true);
    clock.frame();
    const before = box.scrollTop;

    clock.frame(60);

    expect(box.scrollTop - before).toBeLessThanOrEqual(MAX_FOLLOW_STEP_PX);
  });

  test("layout that moves the view mid-follow spends that frame's step", () => {
    const { box, scroller, clock } = setup(new FakeBox(1000, 0));
    box.scrollHeight = 900;
    scroller.toBottom(box, true);
    clock.frame();
    clock.frame();
    box.scrollTop += 30;
    const before = box.scrollTop;

    clock.frame();

    expect(box.scrollTop - before).toBeLessThanOrEqual(MAX_FOLLOW_STEP_PX - 30);
  });

  test("content that shrinks above the end in a stepped frame takes back up to that frame's step", () => {
    const { box, scroller, clock } = setup(new FakeBox(2000));
    scroller.toBottom(box, true);
    clock.frame();
    clock.frame();
    const before = box.scrollTop;
    clock.frame();
    const stepPx = box.scrollTop - before;

    box.scrollHeight -= 10;
    scroller.yieldStep(10, clock.now);
    expect(box.scrollTop).toBeCloseTo(before + stepPx - 10, 5);

    scroller.yieldStep(500, clock.now);
    expect(box.scrollTop).toBeCloseTo(before, 5);
  });

  test("a shrink in a frame the ease hasn't stepped yet never moves the view back and shortens that frame's step", () => {
    const steady = setup(new FakeBox(2000));
    const { box, scroller, clock } = setup(new FakeBox(2000));
    for (const run of [steady, { box, scroller, clock }]) {
      run.scroller.toBottom(run.box, true);
      run.clock.frame();
      run.clock.frame();
    }
    const top = box.scrollTop;

    scroller.yieldStep(10, clock.now + FRAME_MS);
    expect(box.scrollTop).toBe(top);

    clock.frame();
    steady.clock.frame();
    expect(box.scrollTop).toBeCloseTo(steady.box.scrollTop - 10, 5);
  });

  test("a shift does nothing without a running ease", () => {
    const { box, scroller } = setup(new FakeBox(1000, 600));

    scroller.shift(60);

    expect(box.scrollTop).toBe(600);
  });

  test("lands when content shrinks under a running scroll", () => {
    const { box, scroller, ends, play } = setup(new FakeBox(1000, 600));
    box.scrollHeight = 1400;
    scroller.toBottom(box, true);
    play((frame) => {
      if (frame === 3) box.scrollHeight = 1000;
    });

    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("cancel stops the scroll where it is", () => {
    const { box, scroller, ends, clock } = setup(new FakeBox(1000, 100));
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
