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
