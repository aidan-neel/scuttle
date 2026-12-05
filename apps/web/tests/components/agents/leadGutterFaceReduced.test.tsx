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

const render = async (slotTop: number) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const current = root;
  await act(async () => current.render(<Column slotTop={slotTop} />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
};

const face = () => document.querySelector<HTMLElement>("[data-bot-gutter]");

describe("LeadGutterFace under reduced motion", () => {
  test("a hand-off fades the face out where it sat and back in on its new slot", async () => {
    await render(120);
    await render(480);

    expect(face()?.style.transform).toBe("translate(-36px, 480px)");
    expect(face()?.style.opacity).toBe("1");
  });
});
