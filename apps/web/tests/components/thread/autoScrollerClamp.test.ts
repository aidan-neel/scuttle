import { describe, expect, test } from "bun:test";
import { makeAutoScroller, type ScrollBox } from "../../../src/components/thread/autoScroller.ts";
import { FakeBox, FakeClock, setupScroller } from "../../support/scrollFrames.ts";

const VIEWPORT_PX = 400;
const MAX_FRAMES = 240;

/**
 * A box at fractional zoom and DPI: the offset clamps `shortPx` short of
 * `scrollHeight - clientHeight` and snaps down to the device pixel grid.
 */
class ClampedBox implements ScrollBox {
  readonly scrollHeight: number;
  readonly clientHeight = VIEWPORT_PX;
  readonly #shortPx: number;
  readonly #gridPx: number;
  #scrollTop: number;

  constructor(scrollHeight: number, scrollTop: number, shortPx: number, gridPx = 0) {
    this.scrollHeight = scrollHeight;
    this.#shortPx = shortPx;
    this.#gridPx = gridPx;
    this.#scrollTop = this.#clamp(scrollTop);
  }

  get scrollTop() {
    return this.#scrollTop;
  }

  set scrollTop(value: number) {
    this.#scrollTop = this.#clamp(value);
  }

  get realEnd() {
    return this.#clamp(Number.POSITIVE_INFINITY);
  }

  #clamp(value: number) {
    const max = this.scrollHeight - this.clientHeight - this.#shortPx;
    const clamped = Math.max(0, Math.min(value, max));
    return this.#gridPx === 0 ? clamped : Math.floor(clamped / this.#gridPx) * this.#gridPx;
  }
}

const run = (box: ClampedBox) => {
  const clock = new FakeClock();
  const ends: ScrollBox[] = [];
  const scroller = makeAutoScroller((el) => ends.push(el), clock);
  scroller.toBottom(box, true);
  let frames = 0;
  while (!clock.idle && frames < MAX_FRAMES) {
    clock.frame();
    frames += 1;
  }
  return { frames, scroller, ends };
};

const plainFrames = (from: number) => {
  const { box, scroller, play } = setupScroller(new FakeBox(1_000 + VIEWPORT_PX, from));
  scroller.toBottom(box, true);
  return play().length - 1;
};

describe("makeAutoScroller on a box that clamps short of its end", () => {
  test("settles within 3 frames when the offset already rests 1.75px short", () => {
    const box = new ClampedBox(1_000 + VIEWPORT_PX, 1_000, 1.75);
    const { frames, scroller, ends } = run(box);

    expect(frames).toBeLessThanOrEqual(3);
    expect(scroller.isActive()).toBe(false);
    expect(ends).toHaveLength(1);
    expect(box.scrollTop).toBe(box.realEnd);
  });

  test.each([1, 1.75, 2])(
    "a trip toward an end %ppx short lands instead of spinning",
    (shortPx) => {
      const box = new ClampedBox(1_000 + VIEWPORT_PX, 400, shortPx, 1 / (1.25 * 1.05));
      const { frames, scroller, ends } = run(box);

      expect(frames).toBeLessThanOrEqual(plainFrames(400) + 3);
      expect(scroller.isActive()).toBe(false);
      expect(ends).toHaveLength(1);
      expect(box.realEnd - box.scrollTop).toBeLessThan(1);
    },
  );
});
