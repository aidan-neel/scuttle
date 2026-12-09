import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const reducedMotion = (query: string) => ({
  matches: query === "(prefers-reduced-motion: reduce)",
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});

describe("useStickToBottom under reduced motion", () => {
  let watched: Array<Node> = [];
  let observeSpy: ReturnType<typeof spyOn> | null = null;
  let mediaSpy: ReturnType<typeof spyOn> | null = null;

  beforeEach(() => {
    watched = [];
    mediaSpy = spyOn(window, "matchMedia").mockImplementation(reducedMotion);
    const observe = MutationObserver.prototype.observe;
    observeSpy = spyOn(MutationObserver.prototype, "observe").mockImplementation(function (
      this: MutationObserver,
      target: Node,
      options?: MutationObserverInit,
    ) {
      watched.push(target);
      observe.call(this, target, options);
    });
  });

  afterEach(() => {
    observeSpy?.mockRestore();
    mediaSpy?.mockRestore();
  });

  test("watches the transcript for settling changes, never the whole page", async () => {
    await openConversation(2_000);

    expect(watched.length).toBeGreaterThan(0);
    expect(watched).not.toContain(document.body);
    expect(
      watched.every((node) => node instanceof HTMLElement && node.dataset.atBottom !== undefined),
    ).toBe(true);
  });

  test("settles a burst of transcript mutations once, in the next frame", async () => {
    const { box, frame } = await openConversation(2_000);
    const content = box.content;
    if (content === null) throw new Error("The conversation never attached its content");
    const request = globalThis.requestAnimationFrame;
    let requested = 0;
    globalThis.requestAnimationFrame = (callback) => {
      requested += 1;
      return request(callback);
    };

    await act(async () => {
      for (let step = 0; step < 20; step += 1) content.className = `step-${step}`;
      await Promise.resolve();
    });
    await act(async () => {
      for (let step = 0; step < 20; step += 1) content.style.opacity = String(step / 20);
      await Promise.resolve();
    });

    expect(requested).toBe(1);
    await frame();
    globalThis.requestAnimationFrame = request;
  });
});
