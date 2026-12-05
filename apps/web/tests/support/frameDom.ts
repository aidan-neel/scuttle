import { spyOn } from "bun:test";

export interface FrameDom {
  readonly state: { focused: boolean; visibility: DocumentVisibilityState; reducedMotion: boolean };
  readonly pendingFrames: () => number;
  readonly step: (frames: number, frameMs?: number) => void;
  readonly blur: () => void;
  readonly focus: () => void;
  readonly changeVisibility: () => void;
  readonly restore: () => void;
}

export const installFrameDom = (): FrameDom => {
  const state: FrameDom["state"] = { focused: true, visibility: "visible", reducedMotion: false };
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  let now = 0;
  const originals = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IntersectionObserver: globalThis.IntersectionObserver,
  };

  Reflect.set(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame += 1;
    frames.set(nextFrame, callback);
    return nextFrame;
  });
  Reflect.set(globalThis, "cancelAnimationFrame", (id: number) => frames.delete(id));
  Reflect.set(
    globalThis,
    "IntersectionObserver",
    class {
      readonly #callback: (entries: ReadonlyArray<{ isIntersecting: boolean }>) => void;

      constructor(callback: (entries: ReadonlyArray<{ isIntersecting: boolean }>) => void) {
        this.#callback = callback;
      }

      observe() {
        this.#callback([{ isIntersecting: true }]);
      }

      disconnect() {}
    },
  );
  const hasFocus = spyOn(document, "hasFocus").mockImplementation(() => state.focused);
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state.visibility,
  });
  const matchMedia = spyOn(window, "matchMedia").mockImplementation((query: string) => {
    const list = new EventTarget();
    return Object.assign(list, {
      matches: state.reducedMotion && query.includes("reduce"),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
    });
  });

  return {
    state,
    pendingFrames: () => frames.size,
    step: (count, frameMs = 1000 / 60) => {
      for (let index = 0; index < count; index += 1) {
        now += frameMs;
        const due = [...frames];
        frames.clear();
        for (const [, callback] of due) callback(now);
      }
    },
    blur: () => {
      state.focused = false;
      window.dispatchEvent(new Event("blur"));
    },
    focus: () => {
      state.focused = true;
      window.dispatchEvent(new Event("focus"));
    },
    changeVisibility: () => document.dispatchEvent(new Event("visibilitychange")),
    restore: () => {
      hasFocus.mockRestore();
      matchMedia.mockRestore();
      Reflect.deleteProperty(document, "visibilityState");
      Reflect.set(globalThis, "requestAnimationFrame", originals.requestAnimationFrame);
      Reflect.set(globalThis, "cancelAnimationFrame", originals.cancelAnimationFrame);
      Reflect.set(globalThis, "IntersectionObserver", originals.IntersectionObserver);
    },
  };
};
