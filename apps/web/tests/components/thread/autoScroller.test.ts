import { describe, expect, test } from "bun:test";
import { makeAutoScroller, type ScrollBox } from "../../../src/components/thread/autoScroller.ts";

const FALLBACK_MS = 20;

class FakeBox implements ScrollBox {
  scrollHeight: number;
  readonly clientHeight = 400;
  readonly smoothTargets: number[] = [];
  readonly #listeners = new Set<() => void>();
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

  scrollTo({ top }: { readonly top: number }) {
    this.smoothTargets.push(top);
  }

  addEventListener(_type: "scrollend", listener: () => void) {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: "scrollend", listener: () => void) {
    this.#listeners.delete(listener);
  }

  get listenerCount() {
    return this.#listeners.size;
  }

  fireScrollEnd() {
    for (const listener of this.#listeners) listener();
  }
}

const setup = (box: FakeBox) => {
  const ends: ScrollBox[] = [];
  const scroller = makeAutoScroller((el) => {
    el.scrollTop = el.scrollHeight;
    ends.push(el);
  }, FALLBACK_MS);
  return { box, scroller, ends };
};

describe("makeAutoScroller", () => {
  test("snaps without becoming active when the box is already near the bottom", () => {
    const { box, scroller, ends } = setup(new FakeBox(1000, 590));
    scroller.start(box, true);
    expect(scroller.isActive()).toBe(false);
    expect(box.smoothTargets).toEqual([]);
    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("snaps without becoming active when reduced motion is preferred", () => {
    const { box, scroller } = setup(new FakeBox(1000));
    scroller.start(box, false);
    expect(scroller.isActive()).toBe(false);
    expect(box.scrollTop).toBe(600);
  });

  test("ends on scrollend and then follows growth immediately", () => {
    const { box, scroller, ends } = setup(new FakeBox(1000));
    scroller.start(box, true);
    expect(scroller.isActive()).toBe(true);
    box.fireScrollEnd();
    expect(scroller.isActive()).toBe(false);
    expect(ends).toHaveLength(1);
    expect(box.listenerCount).toBe(0);

    box.scrollHeight = 1300;
    scroller.follow(box);
    expect(box.scrollTop).toBe(900);
  });

  test("ends on the fallback timer when scrollend never fires", async () => {
    const { box, scroller, ends } = setup(new FakeBox(1000));
    scroller.start(box, true);
    await Bun.sleep(FALLBACK_MS * 3);
    expect(scroller.isActive()).toBe(false);
    expect(box.listenerCount).toBe(0);
    expect(box.scrollTop).toBe(600);
    expect(ends).toHaveLength(1);
  });

  test("retargets a running scroll on growth without extending its fallback", async () => {
    const { box, scroller, ends } = setup(new FakeBox(1000));
    scroller.start(box, true);
    for (let step = 1; step <= 8; step += 1) {
      await Bun.sleep(FALLBACK_MS / 4);
      box.scrollHeight = 1000 + step * 50;
      scroller.follow(box);
    }
    expect(scroller.isActive()).toBe(false);
    expect(box.smoothTargets[1]).toBe(1050);
    expect(box.scrollTop).toBe(1000);
    expect(ends).toHaveLength(1);
  });

  test("cancel stops the scroll without snapping, so a reader who scrolled up stays put", async () => {
    const { box, scroller, ends } = setup(new FakeBox(1000, 100));
    scroller.start(box, true);
    scroller.cancel();
    await Bun.sleep(FALLBACK_MS * 3);
    expect(box.scrollTop).toBe(100);
    expect(box.listenerCount).toBe(0);
    expect(ends).toEqual([]);
  });
});
