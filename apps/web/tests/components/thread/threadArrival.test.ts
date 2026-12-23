import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { detectRenderMode, resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import {
  offerComposerHandoff,
  takeComposerHandoff,
} from "../../../src/components/thread/composerHandoff.ts";
import { playThreadArrival } from "../../../src/components/thread/threadArrival.ts";

const HOME_SURFACE = { left: 424, top: 477, width: 720, height: 102 };
const THREAD_SURFACE = { x: 300, y: 805, width: 864, height: 44 };

const contextFor = (renderer: string) => ({
  getExtension: (name: string) =>
    name === "WEBGL_debug_renderer_info"
      ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
      : { loseContext: () => undefined },
  getParameter: () => renderer,
});

const useRenderer = (renderer: string) => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", () => contextFor(renderer));
  resetRenderModeCache();
  detectRenderMode();
};

const mountThread = () => {
  document.body.innerHTML = `<main data-workspace-canvas><h1 data-thread-title></h1><div data-user-message></div><div id="column"><div data-composer><form><div data-composer-add></div><div data-composer-actions></div></form></div></div></main>`;
  const column = document.getElementById("column");
  if (column === null) throw new Error("The thread did not mount");
  const { x, y, width, height } = THREAD_SURFACE;
  spyOn(HTMLFormElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(x, y, width, height),
  );
  return column;
};

beforeAll(() => GlobalRegistrator.register());

beforeEach(() => {
  useRenderer("Apple M3");
  takeComposerHandoff("any");
});

afterEach(() => mock.restore());

afterAll(async () => {
  await GlobalRegistrator.unregister();
  resetRenderModeCache();
});

describe("playThreadArrival", () => {
  test("glides the composer from where Home had it and leaves no transform behind", () => {
    const column = mountThread();
    const animate = spyOn(column, "animate");
    offerComposerHandoff("thread-1", HOME_SURFACE);

    playThreadArrival("thread-1", column);

    expect(animate.mock.calls[0]?.[0]).toEqual([
      { transform: "translate3d(52px, -270px, 0)" },
      { transform: "none" },
    ]);
    expect(column.style.transform).toBe("");
  });

  test("settles from Home's taller, narrower surface and then leaves the real one alone", () => {
    const column = mountThread();
    const animate = spyOn(HTMLElement.prototype, "animate");
    offerComposerHandoff("thread-1", HOME_SURFACE);

    playThreadArrival("thread-1", column);

    const form = column.querySelector("form");
    const settling = animate.mock.calls.findIndex(([frames]) =>
      JSON.stringify(frames).includes("inset"),
    );
    expect(animate.mock.calls[settling]?.[0]).toEqual([
      { inset: "-58px 72px 0 72px" },
      { inset: "0px" },
    ]);
    expect(form?.querySelector("span")).not.toBeNull();

    const animation = animate.mock.results[settling]?.value;
    if (animation === undefined || animation === null)
      throw new Error("The surface did not settle");
    Reflect.get(animation, "onfinish")();
    expect(form?.querySelector("span")).toBeNull();
    expect(form?.classList.contains("bg-transparent!")).toBe(false);
  });

  test("stays still when the thread was not opened from Home", () => {
    const column = mountThread();
    const animate = spyOn(column, "animate");

    playThreadArrival("thread-1", column);

    expect(animate).not.toHaveBeenCalled();
  });

  test("stays still on a software renderer, and uses the handoff up", () => {
    useRenderer("Google SwiftShader");
    const column = mountThread();
    const animate = spyOn(column, "animate");
    offerComposerHandoff("thread-1", HOME_SURFACE);

    playThreadArrival("thread-1", column);

    expect(animate).not.toHaveBeenCalled();
    expect(takeComposerHandoff("thread-1")).toBeNull();
  });
});
