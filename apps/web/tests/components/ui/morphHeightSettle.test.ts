import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { settleMorphedContent } from "../../../src/components/ui/MorphHeight.tsx";
import { initRenderMode, resetRenderModeCache } from "../../../src/lib/renderMode.ts";

const GPU_PROBE = {
  getExtension: (name: string) =>
    name === "WEBGL_debug_renderer_info"
      ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
      : { loseContext: () => undefined },
  getParameter: (param: number) => (param === 1 ? "Apple M-series" : "Apple"),
};

let reduced = false;
let realGetContext: unknown;

beforeAll(() => {
  GlobalRegistrator.register();
  realGetContext = Reflect.get(HTMLCanvasElement.prototype, "getContext");
  Reflect.set(HTMLCanvasElement.prototype, "getContext", () => GPU_PROBE);
  Reflect.set(window, "matchMedia", (query: string) => ({
    matches: reduced && query.includes("reduce"),
  }));
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", realGetContext);
  resetRenderModeCache();
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  resetRenderModeCache();
  initRenderMode();
  reduced = false;
});

const animatedNode = () => {
  const node = document.createElement("div");
  const animate = mock(() => undefined);
  Reflect.set(node, "animate", animate);
  return { node, animate };
};

describe("settleMorphedContent", () => {
  test("fades the new content in on a GPU renderer", () => {
    const { node, animate } = animatedNode();
    settleMorphedContent(node);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  test("leaves the content still when the user prefers reduced motion", () => {
    reduced = true;
    const { node, animate } = animatedNode();
    settleMorphedContent(node);
    expect(animate).not.toHaveBeenCalled();
  });

  test("ignores a missing node", () => {
    expect(() => settleMorphedContent(null)).not.toThrow();
  });
});
