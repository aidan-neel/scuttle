import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { settleWatchTargets } from "../../../src/components/thread/settleWatch.ts";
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

describe("settleWatchTargets", () => {
  test("watches the transcript and the composer dock that shares its column", () => {
    const column = document.createElement("div");
    const frame = document.createElement("div");
    const scroller = document.createElement("div");
    const dock = document.createElement("div");
    dock.className = "composer-dock";
    frame.append(scroller);
    column.append(frame, dock);

    expect(settleWatchTargets(scroller)).toEqual([scroller, dock]);
  });

  test("watches only the transcript when no composer dock sits beside it", () => {
    const frame = document.createElement("div");
    const scroller = document.createElement("div");
    frame.append(scroller);
    document.body.append(frame);

    expect(settleWatchTargets(scroller)).toEqual([scroller]);
  });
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
});
