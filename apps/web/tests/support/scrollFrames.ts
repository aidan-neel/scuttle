import {
  type FrameClock,
  makeAutoScroller,
  type ScrollBox,
} from "../../src/components/thread/autoScroller.ts";

export const FRAME_MS = 1000 / 60;
const VIEWPORT_PX = 400;
const MAX_FRAMES = 240;

export class FakeBox implements ScrollBox {
  scrollHeight: number;
  readonly clientHeight = VIEWPORT_PX;
  /** Every offset script wrote, with the offset it replaced. Layout's own moves aren't here. */
  readonly writes: Array<{ readonly from: number; readonly to: number }> = [];
  #scrollTop = 0;

  constructor(scrollHeight: number, scrollTop = 0) {
    this.scrollHeight = scrollHeight;
    this.#scrollTop = this.#clamp(scrollTop);
  }

  get scrollTop() {
    return this.#scrollTop;
  }

  set scrollTop(value: number) {
    const from = this.#scrollTop;
    this.#scrollTop = this.#clamp(value);
    this.writes.push({ from, to: this.#scrollTop });
  }

  /** Layout moves the offset, as scroll anchoring does when content above the view grows. */
  anchorBy(px: number) {
    this.#scrollTop = this.#clamp(this.#scrollTop + px);
  }

  /** Content shrinks by `px`, and layout clamps the offset to the shorter end. */
  shrink(px: number) {
    this.scrollHeight -= px;
    this.#scrollTop = this.#clamp(this.#scrollTop);
  }

  #clamp(value: number) {
    return Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
  }

  get bottom() {
    return this.scrollHeight - this.clientHeight;
  }
}

export class FakeClock implements FrameClock {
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

/** A scroller on `box` driven by a fake clock whose frames last `frameMs`. */
export const setupScroller = (box: FakeBox, frameMs = FRAME_MS) => {
  const clock = new FakeClock();
  const ends: ScrollBox[] = [];
  const scroller = makeAutoScroller((el) => ends.push(el), clock);

  /** Runs frames until the scroll settles and returns the scroll offset after each one. */
  const play = (onFrame: (frame: number) => void = () => {}) => {
    const tops = [box.scrollTop];
    for (let frame = 1; !clock.idle; frame += 1) {
      if (frame > MAX_FRAMES) throw new Error("The scroll never settled");
      clock.frame(frameMs);
      onFrame(frame);
      tops.push(box.scrollTop);
    }
    return tops;
  };

  return { box, clock, scroller, ends, play };
};

export const steps = (tops: ReadonlyArray<number>) =>
  tops.slice(1).map((top, i) => top - (tops[i] ?? 0));
