import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import {
  type ScrollHold,
  useStickToBottom,
} from "../../../src/components/thread/useStickToBottom.ts";

type ClientModule = typeof import("react-dom/client");

const VIEWPORT_PX = 600;
const AT = "2026-12-04T00:00:00.000Z";

const turn = (id: string): ThreadTurn => ({
  id: TurnId.make(id),
  threadId: ThreadId.make("thread-1"),
  userMessage: `Prompt ${id}`,
  assistantMessage: `Reply ${id}`,
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals: [],
  status: "completed",
  startedAt: AT,
});

const TURNS = [turn("turn-1"), turn("turn-2"), turn("turn-3")];

/** A scroll box whose layout the test owns. Like a browser, it reports a scroll one frame late. */
class FakeScrollBox {
  contentHeight: number;
  viewport = VIEWPORT_PX;
  scrollPending = false;
  el: HTMLDivElement | null = null;
  #top = 0;

  constructor(contentHeight: number) {
    this.contentHeight = contentHeight;
  }

  get scrollTop() {
    return this.#top;
  }

  get gap() {
    return Math.max(this.viewport, this.contentHeight) - this.viewport - this.#top;
  }

  attach(el: HTMLDivElement) {
    this.el = el;
    Object.defineProperties(el, {
      clientHeight: { configurable: true, get: () => this.viewport },
      scrollHeight: {
        configurable: true,
        get: () => Math.max(this.viewport, this.contentHeight),
      },
      scrollTop: {
        configurable: true,
        get: () => this.#top,
        set: (value: number) => this.scrollTo(value),
      },
    });
  }

  /** Clamps the offset the way layout does after the content or the viewport shrinks. */
  layout() {
    this.scrollTo(this.#top);
  }

  scrollTo(value: number) {
    const max = Math.max(0, this.contentHeight - this.viewport);
    const next = Math.max(0, Math.min(value, max));
    if (next === this.#top) return;
    this.#top = next;
    this.scrollPending = true;
  }
}

const observers = new Set<() => void>();
const frameCallbacks = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;

class FakeResizeObserver {
  readonly #notify: () => void;

  constructor(callback: () => void) {
    this.#notify = callback;
  }

  observe() {
    observers.add(this.#notify);
  }

  unobserve() {}

  disconnect() {
    observers.delete(this.#notify);
  }
}

const realGlobals = {
  ResizeObserver: globalThis.ResizeObserver,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
};

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  realGlobals.ResizeObserver = globalThis.ResizeObserver;
  realGlobals.requestAnimationFrame = globalThis.requestAnimationFrame;
  realGlobals.cancelAnimationFrame = globalThis.cancelAnimationFrame;
});

beforeEach(() => {
  Reflect.set(globalThis, "ResizeObserver", FakeResizeObserver);
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frameCallbacks.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frameCallbacks.delete(id);
  };
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  observers.clear();
  frameCallbacks.clear();
  globalThis.ResizeObserver = realGlobals.ResizeObserver;
  globalThis.requestAnimationFrame = realGlobals.requestAnimationFrame;
  globalThis.cancelAnimationFrame = realGlobals.cancelAnimationFrame;
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Conversation({
  box,
  onScrollHold,
}: {
  readonly box: FakeScrollBox;
  readonly onScrollHold: (hold: ScrollHold) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { isAtBottom, scrollHold } = useStickToBottom(scrollRef, contentRef, TURNS, "thread-1");

  useLayoutEffect(() => onScrollHold(scrollHold), [onScrollHold, scrollHold]);

  return (
    <div
      ref={(el) => {
        if (el) box.attach(el);
        scrollRef.current = el;
      }}
      data-at-bottom={String(isAtBottom)}
    >
      <div ref={contentRef} />
    </div>
  );
}

const openConversation = async (contentHeight: number) => {
  const box = new FakeScrollBox(contentHeight);
  let scrollHold: ScrollHold | null = null;
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <Conversation
        box={box}
        onScrollHold={(hold) => {
          scrollHold = hold;
        }}
      />,
    ),
  );

  /** Delivers the frame's late scroll event, then its animation frame callbacks. */
  const frame = () =>
    act(async () => {
      if (box.scrollPending) {
        box.scrollPending = false;
        box.el?.dispatchEvent(new Event("scroll"));
      }
      const callbacks = [...frameCallbacks.values()];
      frameCallbacks.clear();
      for (const callback of callbacks) callback(performance.now());
    });

  const resize = () =>
    act(async () => {
      for (const notify of [...observers]) notify();
    });

  await frame();

  return {
    box,
    frame,
    resize,
    holdScroll: (prepend: () => void) =>
      act(async () => {
        if (scrollHold === null) throw new Error("The conversation never exposed its scroll hold");
        scrollHold.keepPlace(prepend);
      }),
    showsAtBottom: () => box.el?.dataset["atBottom"] === "true",
  };
};

describe("useStickToBottom after a conversation opens", () => {
  test("stays at the bottom when a second height change lands before the follow's scroll event", async () => {
    const view = await openConversation(2_000);
    expect(view.box.gap).toBe(0);

    view.box.contentHeight += 150;
    await view.resize();
    view.box.contentHeight += 400;
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("stays at the bottom when content grows right after the turn window mounts earlier turns", async () => {
    const view = await openConversation(2_000);

    await view.holdScroll(() => {
      view.box.contentHeight += 1_200;
    });
    view.box.contentHeight += 300;
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("lets a reader who scrolls up keep their place while content keeps growing", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 120;

    view.box.scrollTo(readingTop);
    await view.frame();
    view.box.contentHeight += 500;
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.box.gap).toBe(620);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("lets a reader scroll up in the same frame that content grows", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 60;

    view.box.contentHeight += 400;
    view.box.scrollTo(readingTop);
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
});

describe("useStickToBottom when the view itself resizes", () => {
  test("stays pinned and snaps to the new bottom when the dock grows under a pinned reader", async () => {
    const view = await openConversation(2_000);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("follows again when the dock grows under a reader that collapsing content left at the end", async () => {
    const view = await openConversation(2_000);
    view.box.scrollTo(view.box.scrollTop - 100);
    await view.frame();
    view.box.contentHeight -= 100;
    view.box.layout();
    await view.frame();
    await view.resize();
    expect(view.box.gap).toBe(0);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps a reader who scrolled up in place when the dock grows", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 400;
    view.box.scrollTo(readingTop);
    await view.frame();

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("clears the scroll-to-end state when the content shrinks to fit the view", async () => {
    const view = await openConversation(2_000);
    view.box.scrollTo(0);
    await view.frame();
    expect(view.showsAtBottom()).toBe(false);

    view.box.contentHeight = 400;
    view.box.layout();
    await view.resize();
    await view.frame();

    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight = 1_400;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
  });
});
