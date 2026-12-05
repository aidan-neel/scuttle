import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import { type ScrollHold, useStickToBottom } from "../../src/components/thread/useStickToBottom.ts";

type ClientModule = typeof import("react-dom/client");

const VIEWPORT_PX = 600;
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

/** A scroll box whose layout the test owns. Like a browser, it reports a scroll one frame late. */
export class FakeScrollBox {
  contentHeight: number;
  viewport = VIEWPORT_PX;
  scrollPending = false;
  /** Like a browser, clamps the offset whenever script reads the layout. */
  clampOnRead = false;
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
        get: () => {
          if (this.clampOnRead) this.layout();
          return Math.max(this.viewport, this.contentHeight);
        },
      },
      scrollTop: {
        configurable: true,
        get: () => {
          if (this.clampOnRead) this.layout();
          return this.#top;
        },
        set: (value: number) => {
          this.scrollTo(value);
        },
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
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    for (const callback of callbacks) callback(performance.now());
  });

export const notifyResize = () =>
  act(async () => {
    for (const notify of Array.from(observers)) notify();
  });

interface ConversationControls {
  readonly scrollHold: ScrollHold;
  readonly scrollToBottom: () => void;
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
  const { isAtBottom, scrollHold, scrollToBottom } = useStickToBottom(
    scrollRef,
    contentRef,
    TURNS,
    "thread-1",
  );

  useLayoutEffect(() => onControls({ scrollHold, scrollToBottom }));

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

export const openConversation = async (contentHeight: number) => {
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
  await frame();

  return {
    box,
    frame,
    resize: notifyResize,
    holdScroll: (prepend: () => void) => act(async () => control().scrollHold.keepPlace(prepend)),
    clickScrollToEnd: () => act(async () => control().scrollToBottom()),
    showsAtBottom: () => box.el?.dataset["atBottom"] === "true",
  };
};
