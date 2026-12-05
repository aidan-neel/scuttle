import { describe, expect, test } from "bun:test";
import {
  type FrameClock,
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
  readonly #pending = new Map<number, (nowMs: number) => void>();

  readonly request = (callback: (nowMs: number) => void) => {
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

  frame() {
    this.#now += FRAME_MS;
    const callbacks = [...this.#pending.values()];
    this.#pending.clear();
    for (const callback of callbacks) callback(this.#now);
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
    expect(Math.max(...moves)).toBeLessThan(400 / 3);
    expect(moves.length * FRAME_MS).toBeLessThan(320);
    expect(box.scrollTop).toBe(1000);
    expect(ends).toHaveLength(1);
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
