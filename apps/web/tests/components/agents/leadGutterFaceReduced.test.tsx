import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type FaceModule = typeof import("../../../src/components/agents/LeadGutterFace.tsx");

let client: ClientModule;
let motion: MotionModule;
let faceModule: FaceModule;
let rects: Mock<() => DOMRect>;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const query = (media: string) => ({
    matches: media.includes("prefers-reduced-motion"),
    media,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
  Reflect.set(window, "matchMedia", query);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  // Motion reads the media query once per process, so a file run after the other would inherit it.
  motion.hasReducedMotionListener.current = true;
  motion.prefersReducedMotion.current = true;
  faceModule = await import("../../../src/components/agents/LeadGutterFace.tsx");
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

function Column({ slotTop }: { readonly slotTop: number }) {
  return (
    <div data-top="0">
      <span key={slotTop} data-lead-slot="" data-top={slotTop} data-left="-36" />
      <faceModule.LeadGutterFace slotKey={String(slotTop)}>
        <span data-face="" />
      </faceModule.LeadGutterFace>
    </div>
  );
}

const commit = async (slotTop: number) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const current = root;
  await act(async () => current.render(<Column slotTop={slotTop} />));
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const playFrames = () =>
  act(async () => {
    const start = performance.now();
    for (let ms = 0; ms <= 600; ms += 16) motion.processFrame(start + ms);
  });

const render = async (slotTop: number) => {
  await commit(slotTop);
  await settle();
};

const faces = () => [...document.querySelectorAll<HTMLElement>("[data-bot-gutter]")];

const at = (slotTop: number) =>
  faces().find((node) => node.style.transform === `translate(-36px, ${slotTop}px)`);

const opacityOf = (node: HTMLElement | undefined) => Number(node?.style.opacity ?? 0);

const lit = () => Math.max(...faces().map(opacityOf));

describe("LeadGutterFace under reduced motion", () => {
  test("a hand-off fades the lit face where it sits while its twin fades in on the new slot", async () => {
    await render(120);
    const before = at(120);
    motion.MotionGlobalConfig.skipAnimations = false;
    try {
      await commit(480);

      expect(at(120)).toBe(before);
      expect(opacityOf(before)).toBe(1);
      expect(at(480)).not.toBe(before);
      expect(opacityOf(at(480))).toBeLessThan(0.5);
      expect(lit()).toBeGreaterThanOrEqual(0.5);
    } finally {
      motion.MotionGlobalConfig.skipAnimations = true;
    }
  });

  test("once a hand-off settles, only the face on the new slot is lit", async () => {
    await render(120);
    const before = at(120);
    motion.MotionGlobalConfig.skipAnimations = false;
    motion.MotionGlobalConfig.useManualTiming = true;
    try {
      await commit(480);
      await settle();
      await playFrames();

      expect(opacityOf(at(480))).toBe(1);
      expect(opacityOf(before)).toBe(0);
    } finally {
      motion.MotionGlobalConfig.useManualTiming = false;
      motion.MotionGlobalConfig.skipAnimations = true;
    }
  });

  test("a second hand-off moves the new face on and fades the old one where it sat", async () => {
    await render(120);
    motion.MotionGlobalConfig.skipAnimations = false;
    motion.MotionGlobalConfig.useManualTiming = true;
    try {
      await commit(480);
      await settle();
      await playFrames();
      const second = at(480);

      await commit(720);
      await settle();
      await playFrames();

      expect(opacityOf(at(720))).toBe(1);
      expect(at(720)).not.toBe(second);
      expect(opacityOf(second)).toBe(0);
    } finally {
      motion.MotionGlobalConfig.useManualTiming = false;
      motion.MotionGlobalConfig.skipAnimations = true;
    }
  });

  test("a change on the page outside its column never makes the face read layout", async () => {
    await render(120);
    rects.mockClear();

    const rail = document.createElement("aside");
    document.body.append(rail);
    rail.className = "w-64";
    await Promise.resolve();

    expect(rects).not.toHaveBeenCalled();
  });
});
