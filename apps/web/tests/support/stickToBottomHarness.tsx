import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, type Mock, spyOn } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import {
  OPEN_SETTLE_MS,
  type ScrollHold,
  useStickToBottom,
} from "../../src/components/thread/useStickToBottom.ts";

type ClientModule = typeof import("react-dom/client");

const VIEWPORT_PX = 600;
const FRAME_MS = 16;
const MAX_SETTLE_FRAMES = 120;
const AT = "2026-12-04T00:00:00.000Z";

export const makeTurn = (id: string, status: ThreadTurn["status"] = "completed"): ThreadTurn => ({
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
  status,
  startedAt: AT,
});

const TURNS = [makeTurn("turn-1"), makeTurn("turn-2"), makeTurn("turn-3")];

/**
 * A scroll box whose layout the test owns. Like a browser, it reports a scroll one frame late and
 * clamps the offset as soon as anything reads it after the scroll range shrank.
 */
export class FakeScrollBox {
  contentHeight: number;
  viewport = VIEWPORT_PX;
  /** Where an anchored turn's reserve, which sits outside the content's flow, ends. */
  reserveEnd = 0;
  scrollPending = false;
  /** Like a browser, clamps the offset whenever script reads the layout. */
  clampOnRead = false;
  /** Every offset script wrote, with the offset it replaced. The browser's own moves aren't here. */
  readonly writes: Array<{ readonly from: number; readonly to: number }> = [];
  el: HTMLDivElement | null = null;
  #top = 0;

  constructor(contentHeight: number) {
    this.contentHeight = contentHeight;
  }

  get scrollTop() {
    this.layout();
    return this.#top;
  }

  get extent() {
    return Math.max(this.viewport, this.laidOut, this.reserveEnd);
  }

  content: HTMLDivElement | null = null;

  /** The content's laid-out height: its own and the blank room under it, or its floor if taller. */
  get laidOut() {
    const px = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;
    const style = this.content?.style;
    return Math.max(this.contentHeight + px(style?.paddingBottom), px(style?.minHeight));
  }

  get gap() {
    return this.extent - this.viewport - this.scrollTop;
  }

  attachContent(content: HTMLDivElement) {
    this.content = content;
    content.getBoundingClientRect = () => new DOMRect(0, -this.scrollTop, 0, this.laidOut);
  }

  attach(el: HTMLDivElement) {
    this.el = el;
    el.getBoundingClientRect = () => new DOMRect(0, 0, 0, this.viewport);
    Object.defineProperties(el, {
      clientHeight: { configurable: true, get: () => this.viewport },
      scrollHeight: {
        configurable: true,
        get: () => {
          if (this.clampOnRead) this.layout();
          return this.extent;
        },
      },
      scrollTop: {
        configurable: true,
        get: () => this.scrollTop,
        set: (value: number) => {
          const from = this.scrollTop;
          this.scrollTo(value);
          this.writes.push({ from, to: this.#top });
        },
      },
    });
  }

  /** Clamps the offset the way layout does after the content or the viewport shrinks. */
  layout() {
    this.scrollTo(this.#top);
  }

  scrollTo(value: number) {
    const max = Math.max(0, this.extent - this.viewport);
    const next = Math.max(0, Math.min(value, max));
    if (next === this.#top) return;
    this.#top = next;
    this.scrollPending = true;
  }
}

const observers = new Set<() => void>();
const frameCallbacks = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
let clockMs = 0;
let clockSpy: Mock<() => number> | null = null;

/** Reports each observed element's current box, the way a browser's resize observer does. */
class FakeResizeObserver {
  readonly #targets = new Set<Element>();
  readonly #notify: () => void;

  constructor(callback: ResizeObserverCallback) {
    this.#notify = () => {
      const entries = [...this.#targets].map((target) => {
        const rect = target.getBoundingClientRect();
        const size = { blockSize: rect.height, inlineSize: rect.width };
        return {
          target,
          contentRect: rect,
          borderBoxSize: [size],
          contentBoxSize: [size],
          devicePixelContentBoxSize: [size],
        };
      });
      callback(entries, this);
    };
  }

  observe(target: Element) {
    this.#targets.add(target);
    observers.add(this.#notify);
  }

  unobserve() {}

  disconnect() {
    observers.delete(this.#notify);
  }
}

let client: ClientModule;
let root: Root | null = null;
const teardowns: Array<() => void> = [];

/** Runs `undo` after the current test, for a harness that patches a shared DOM prototype. */
export const afterThisTest = (undo: () => void) => {
  teardowns.push(undo);
};

/** Registers a DOM whose resize observers and animation frames the test drives by hand. */
export const installStickToBottomDom = () => {
  const realGlobals = {
    ResizeObserver: globalThis.ResizeObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };

  beforeAll(async () => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    client = await import("react-dom/client");
    realGlobals.ResizeObserver = globalThis.ResizeObserver;
    realGlobals.requestAnimationFrame = globalThis.requestAnimationFrame;
    realGlobals.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  });

  beforeEach(() => {
    clockMs = 0;
    clockSpy = spyOn(performance, "now").mockImplementation(() => clockMs);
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
    clockSpy?.mockRestore();
    clockSpy = null;
    for (const undo of teardowns.splice(0)) undo();
    globalThis.ResizeObserver = realGlobals.ResizeObserver;
    globalThis.requestAnimationFrame = realGlobals.requestAnimationFrame;
    globalThis.cancelAnimationFrame = realGlobals.cancelAnimationFrame;
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });
};

/** Renders `node` into a fresh root that the next test teardown unmounts. */
export const mountRoot = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return (next: ReactNode) => act(async () => root?.render(next));
};

/** Delivers the frame's late scroll event, then its animation frame callbacks. */
export const deliverFrame = (box: FakeScrollBox) =>
  act(async () => {
    if (box.scrollPending) {
      box.scrollPending = false;
      box.el?.dispatchEvent(new Event("scroll"));
    }
    clockMs += FRAME_MS;
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    for (const callback of callbacks) callback(clockMs);
  });

export const notifyResize = () =>
  act(async () => {
    for (const notify of Array.from(observers)) notify();
  });

interface ConversationControls {
  readonly scrollHold: ScrollHold;
  readonly scrollToBottom: () => void;
  readonly layoutStepped: () => void;
}

function Conversation({
  box,
  onControls,
}: {
  readonly box: FakeScrollBox;
  readonly onControls: (controls: ConversationControls) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { isAtBottom, scrollHold, scrollToBottom, layoutStepped } = useStickToBottom(
    scrollRef,
    contentRef,
    TURNS,
    "thread-1",
  );

  useLayoutEffect(() => onControls({ scrollHold, scrollToBottom, layoutStepped }));

  return (
    <div
      ref={(el) => {
        if (el) box.attach(el);
        scrollRef.current = el;
      }}
      data-at-bottom={String(isAtBottom)}
    >
      <div
        ref={(el) => {
          if (el) box.attachContent(el);
          contentRef.current = el;
        }}
      />
    </div>
  );
}

/**
 * Opens a conversation whose frames each advance a fake clock by 16 ms. Unless `fresh`, the
 * clock then moves past the settle window that follows opening, so growth eases in.
 */
export const openConversation = async (contentHeight: number, { fresh = false } = {}) => {
  const box = new FakeScrollBox(contentHeight);
  let controls: ConversationControls | null = null;
  await mountRoot(
    <Conversation
      box={box}
      onControls={(next) => {
        controls = next;
      }}
    />,
  );

  const control = () => {
    if (controls === null) throw new Error("The conversation never exposed its scroll controls");
    return controls;
  };

  const frame = () => deliverFrame(box);

  /** Plays frames until nothing is scrolling and no frame is queued. */
  const settle = async () => {
    for (let count = 0; frameCallbacks.size > 0 || box.scrollPending; count += 1) {
      if (count >= MAX_SETTLE_FRAMES) throw new Error("The scroll never settled");
      await frame();
    }
  };

  await frame();
  if (!fresh) clockMs += OPEN_SETTLE_MS;

  /** Scrolls the way a mouse wheel does: the wheel event lands before the offset moves. */
  const wheelTo = (top: number) => {
    box.el?.dispatchEvent(new WheelEvent("wheel", { deltaY: top - box.scrollTop }));
    box.scrollTo(top);
  };

  /** Presses on the scroller's own box, as a scrollbar drag does, and moves the offset. */
  const dragScrollbarTo = (top: number) => {
    box.el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    box.scrollTo(top);
  };

  return {
    box,
    frame,
    wheelTo,
    dragScrollbarTo,
    releasePointer: () => window.dispatchEvent(new PointerEvent("pointerup")),
    settle,
    resize: notifyResize,
    holdScroll: (prepend: () => void) =>
      act(async () => {
        const restore = control().scrollHold.holdPlace();
        prepend();
        restore();
      }),
    clickScrollToEnd: () => act(async () => control().scrollToBottom()),
    /** A height engine reports the step it just painted, before any resize observer runs. */
    stepped: () => act(async () => control().layoutStepped()),
    holdEnd: async () => {
      let release = () => {};
      await act(async () => {
        release = control().scrollHold.holdEnd();
      });
      return release;
    },
    showsAtBottom: () => box.el?.dataset["atBottom"] === "true",
  };
};
