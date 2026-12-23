import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { ThreadId } from "@scuttle/shared/ids";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act, use } from "react";
import type { Root } from "react-dom/client";
import {
  canGlide,
  NewThreadHandoff,
  NewThreadTransition,
} from "../../../src/components/home/NewThreadTransition.tsx";
import { QueuedTurnBubbles } from "../../../src/components/thread/QueuedTurnBubbles.tsx";
import {
  getRenderMode,
  initRenderMode,
  resetRenderModeCache,
} from "../../../src/lib/renderMode.ts";

let root: Root;
let canvas: HTMLElement;
const restore: Array<() => void> = [];
function stub(prototype: object, key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(prototype, key);
  Reflect.set(prototype, key, value);
  restore.push(() => {
    if (original) Object.defineProperty(prototype, key, original);
    else Reflect.deleteProperty(prototype, key);
  });
}

let tick: FrameRequestCallback;
const slides: {
  element: Element;
  frames: PropertyIndexedKeyframes;
  currentTime: number;
  cancelled: boolean;
}[] = [];

beforeAll(() => {
  GlobalRegistrator.register();
  stub(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) => {
    tick = callback;
    return 1;
  });
  stub(globalThis, "cancelAnimationFrame", () => {});
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  stub(HTMLCanvasElement.prototype, "getContext", () => ({ getExtension: () => null }));
  localStorage.setItem("scuttle.preferences.v1", JSON.stringify({ ditherBackground: false }));
  stub(Element.prototype, "animate", function (this: Element, frames: PropertyIndexedKeyframes) {
    const animation = {
      element: this,
      frames,
      currentTime: 0,
      pause() {},
      cancelled: false,
      cancel() {
        this.cancelled = true;
      },
    };
    slides.push(animation);
    return animation;
  });
  stub(Element.prototype, "getBoundingClientRect", function (this: Element) {
    return this.closest("section")
      ? new DOMRect(100, 200, 800, 100)
      : new DOMRect(80, 600, 840, 50);
  });
});

beforeEach(async () => {
  initRenderMode();
  const { createRoot } = await import("react-dom/client");
  canvas = document.createElement("main");
  canvas.dataset.workspaceCanvas = "";
  document.body.append(canvas);
  root = createRoot(canvas);
  await render("/");
});
afterEach(async () => {
  await act(async () => root.unmount());
  canvas.remove();
  slides.length = 0;
});
afterAll(async () => {
  for (const reset of restore) reset();
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let send: (navigate: () => Promise<void>) => Promise<void>;
function Home() {
  const handoff = use(NewThreadHandoff);
  send = (navigate) => handoff(canvas.querySelector("section"), "new", navigate);
  return (
    <section>
      <div data-home-hero="">
        <Composer id="prompt" />
      </div>
    </section>
  );
}

function Composer({ id }: { id: string }) {
  return (
    <div data-composer="">
      <form>
        <div data-composer-body="">
          <div contentEditable id={`composer-${id}`} data-composer-input="" />
        </div>
      </form>
      <div data-composer-tray="" />
    </div>
  );
}
async function render(pathname: string, id?: string) {
  await act(async () =>
    root.render(
      <NewThreadTransition pathname={pathname}>
        {pathname === "/" ? <Home /> : id && <Composer id={id} />}
      </NewThreadTransition>,
    ),
  );
}

test("mounting the thread queue leaves renderer detection to startup", async () => {
  resetRenderModeCache();
  await render("/threads/new");
  const noop = () => {};
  await act(async () =>
    root.render(
      <NewThreadTransition pathname="/threads/new">
        <QueuedTurnBubbles
          items={[
            {
              id: "queued",
              threadId: ThreadId.make("new"),
              prompt: "Follow up",
              position: 1,
              status: "queued",
              createdAt: "2026-12-01T00:00:00Z",
              updatedAt: "2026-12-01T00:00:00Z",
            },
          ]}
          running
          editingId={null}
          busyId={null}
          onSteerNow={noop}
          onEdit={noop}
          onCancelEdit={noop}
          onRemove={noop}
        />
      </NewThreadTransition>,
    ),
  );
  expect(getRenderMode()).toBeNull();
  const spinner = canvas.querySelector('[aria-label="Queued"]');
  expect(spinner?.classList.contains("animate-spinner")).toBe(false);
  await act(async () => initRenderMode());
  expect(spinner?.classList.contains("animate-spinner")).toBe(true);
});

test("the matching dock consumes the home measurements once, even when it mounts late", async () => {
  await act(() => send(async () => {}));
  await render("/threads/new");
  expect(canvas.querySelector("[inert] [data-home-hero]")).not.toBeNull();
  expect(canvas.querySelector("[contenteditable],form")).toBeNull();
  expect(slides).toHaveLength(0);
  await render("/threads/new", "new");
  const lead = slides.find((s) => s.element.matches("form"));
  expect(lead?.frames.transform).toEqual([`translate(0px, -375px) scale(${800 / 840}, 2)`, "none"]);
  expect(slides.find((s) => s.element.hasAttribute("inert"))?.frames.opacity).toEqual([1, 0]);
  tick(0);
  tick(300);
  expect(lead?.currentTime).toBeCloseTo(1000 / 30);
  expect(slides.every((s) => s.currentTime === lead?.currentTime)).toBe(true);
  await act(async () => {
    for (let now = 316; now <= 684; now += 16) tick(now);
  });
  expect(canvas.querySelector("[data-home-hero]")).toBeNull();
  expect(slides.every((s) => s.cancelled)).toBe(true);
  slides.length = 0;
  await render("/threads/old", "old");
  await render("/threads/new", "new");
  expect(slides).toHaveLength(0);
});

test("a failed navigation clears the handoff", async () => {
  await act(async () => {
    await expect(
      send(async () => {
        throw new Error("cancelled");
      }),
    ).rejects.toThrow("cancelled");
  });
  await render("/threads/new", "new");
  expect(slides).toHaveLength(0);
});

test("a different thread discards a pending handoff", async () => {
  await act(() => send(async () => {}));
  await render("/threads/other", "other");
  await render("/threads/new", "new");
  expect(slides).toHaveLength(0);
});

test("switching tabs mid-slide releases the dock and never replays the slide", async () => {
  await act(() => send(async () => {}));
  await render("/threads/new", "new");
  expect(slides.length).toBeGreaterThan(0);
  await render("/threads/other", "other");
  expect(slides.every((s) => s.cancelled)).toBe(true);
  slides.length = 0;
  await render("/threads/new", "new");
  expect(slides).toHaveLength(0);
});

test("only hardware rendering without reduced motion glides", () => {
  expect(canGlide("hardware", false)).toBe(true);
  expect(canGlide("hardware", true)).toBe(false);
  expect(canGlide("software", false)).toBe(false);
  expect(canGlide(null, false)).toBe(false);
});
