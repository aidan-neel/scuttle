import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type FaceModule = typeof import("../../../src/components/agents/LeadGutterFace.tsx");
type RewrapModule = typeof import("../../../src/components/thread/crew/columnRewrap.ts");

let client: ClientModule;
let motion: MotionModule;
let faceModule: FaceModule;
let rewrapModule: RewrapModule;
let rects: Mock<() => DOMRect>;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  // Motion reads the media query once per process, so a file run after the other would inherit it.
  motion.hasReducedMotionListener.current = true;
  motion.prefersReducedMotion.current = false;
  faceModule = await import("../../../src/components/agents/LeadGutterFace.tsx");
  rewrapModule = await import("../../../src/components/thread/crew/columnRewrap.ts");
  rects = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const top = Number(this.dataset.top ?? 0);
    const left = Number(this.dataset.left ?? 0);
    return DOMRect.fromRect({ x: left, y: top, width: 24, height: 24 });
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  rects.mockRestore();
  motion.MotionGlobalConfig.skipAnimations = false;
  motion.hasReducedMotionListener.current = false;
  motion.prefersReducedMotion.current = null;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Column({ slotTop }: { readonly slotTop: number | null }) {
  return (
    <div data-top="0">
      {slotTop !== null && (
        <span key={slotTop} data-lead-slot="" data-top={slotTop} data-left="-36" />
      )}
      <faceModule.LeadGutterFace slotKey={String(slotTop)}>
        <span data-face="" />
      </faceModule.LeadGutterFace>
    </div>
  );
}

const render = async (slotTop: number | null) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const current = root;
  await act(async () => current.render(<Column slotTop={slotTop} />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

const face = () => document.querySelector<HTMLElement>("[data-bot-gutter]");

const shown = () => face()?.style.opacity;

describe("LeadGutterFace", () => {
  test("sits on its slot, fully shown, from the first frame", async () => {
    await render(120);

    expect(face()?.style.transform).toBe("translate(-36px, 120px)");
    expect(shown()).toBe("1");
  });

  test("hands off by moving the same element to the new slot, never hiding it", async () => {
    await render(120);
    const before = face();

    await render(480);

    expect(face()).toBe(before);
    expect(shown()).toBe("1");
    expect(face()?.style.transform).toBe("translate(-36px, 480px)");
  });

  test("a slot that leaves in one commit and returns in the next never dims the face", async () => {
    await render(120);
    const current = root;
    const node = face();
    if (current === null || node === null) throw new Error("no face");
    let dimmest = 1;
    const watch = new MutationObserver(() => {
      dimmest = Math.min(dimmest, Number(node.style.opacity || 1));
    });
    watch.observe(node, { attributeFilter: ["style"] });

    await act(async () => current.render(<Column slotTop={null} />));
    await act(async () => current.render(<Column slotTop={480} />));
    watch.disconnect();

    expect(dimmest).toBe(1);
    expect(shown()).toBe("1");
  });

  test("a slot that leaves keeps the face lit on its last spot while it might come back", async () => {
    await render(120);
    const current = root;
    if (current === null) throw new Error("no root");

    await act(async () => current.render(<Column slotTop={null} />));

    expect(shown()).toBe("1");
    expect(face()?.style.transform).toBe("translate(-36px, 120px)");
  });

  test("a column rewrap moves the face to its slot at once, before any frame", async () => {
    await render(120);
    const slot = document.querySelector<HTMLElement>("[data-lead-slot]");
    const column = slot?.parentElement;
    if (slot === null || column === null || column === undefined) throw new Error("no slot");

    slot.dataset.top = "188";
    column.dispatchEvent(new Event(rewrapModule.COLUMN_REWRAPPED));

    expect(face()?.style.transform).toBe("translate(-36px, 188px)");
  });

  test("a face with no slot hides on the element the page shows, not only inside it", async () => {
    await render(null);

    expect(face()?.style.opacity).toBe("0");
  });

  test("follows a row added above its slot after the hand-off, before the next frame", async () => {
    await render(120);
    const slot = document.querySelector<HTMLElement>("[data-lead-slot]");
    if (slot === null) throw new Error("no slot");

    slot.dataset.top = "264";
    slot.before(document.createElement("p"));
    await Promise.resolve();

    expect(face()?.style.transform).toBe("translate(-36px, 264px)");
  });

  test("a reply streaming in under its slot never makes the face read layout", async () => {
    await render(120);
    const slot = document.querySelector<HTMLElement>("[data-lead-slot]");
    if (slot === null) throw new Error("no slot");
    const reply = document.createElement("p");
    slot.after(reply);
    await Promise.resolve();
    rects.mockClear();

    reply.append("another streamed line");
    reply.style.height = "48px";
    await Promise.resolve();

    expect(rects).not.toHaveBeenCalled();
  });

  test("longer trips ease a little longer but never past the view's quick range", () => {
    expect(faceModule.flightFor(100).visualDuration).toBe(0.2);
    expect(faceModule.flightFor(300).visualDuration).toBeCloseTo(0.273);
    expect(faceModule.flightFor(1500).visualDuration).toBe(0.32);
  });

  test("a face above the screen enters from just past the top edge, not the reply's top", () => {
    const view = { top: 2000, bottom: 2800 };

    expect(faceModule.flightStart(400, 2600, view)).toBe(1976);
  });

  test("a trip that stays off screen lands at once, unseen", () => {
    expect(faceModule.flightStart(400, 1000, { top: 2000, bottom: 2800 })).toBe(1000);
  });

  test("a face below the screen enters from the bottom edge", () => {
    const view = { top: 0, bottom: 800 };

    expect(faceModule.flightStart(2400, 300, view)).toBe(800);
    expect(faceModule.flightStart(2400, 1200, view)).toBe(1200);
  });

  test("a scroll on while the face flies down the column carries it back against its flight", () => {
    expect(faceModule.scrollsAgainst(116, 34)).toBe(true);
    expect(faceModule.scrollsAgainst(-80, -20)).toBe(true);
  });

  test("a scroll that carries the face along its flight, or only nudges it, leaves the glide", () => {
    expect(faceModule.scrollsAgainst(116, -34)).toBe(false);
    expect(faceModule.scrollsAgainst(7, 1)).toBe(false);
  });

  test("a face already on screen starts where it is", () => {
    expect(faceModule.flightStart(500, 2600, { top: 0, bottom: 800 })).toBe(500);
  });
});
