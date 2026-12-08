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
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import { MotionGlobalConfig, processFrame } from "motion/react";
import { useMeasuredHeight } from "../../src/lib/useMeasuredHeight.ts";

type ClientModule = typeof import("react-dom/client");

type Entry = { readonly borderBoxSize: ReadonlyArray<{ readonly blockSize: number }> };
const observers = new Set<() => void>();

/** Reports each observed element's current height, as a browser does after layout. */
class FakeResizeObserver {
  readonly #callback: (entries: ReadonlyArray<Entry>) => void;
  readonly #notify = () => {
    if (this.#target === null) return;
    this.#callback([
      { borderBoxSize: [{ blockSize: this.#target.getBoundingClientRect().height }] },
    ]);
  };
  #target: Element | null = null;

  constructor(callback: (entries: ReadonlyArray<Entry>) => void) {
    this.#callback = callback;
  }

  observe(target: Element) {
    this.#target = target;
    observers.add(this.#notify);
  }

  unobserve() {}

  disconnect() {
    observers.delete(this.#notify);
  }
}

let client: ClientModule;
let root: Root | null = null;
let naturalPx = 120;
let chromePx = 0;
let reads: Array<{ readonly box: boolean; readonly inline: string }> = [];
let realResizeObserver: unknown;

beforeAll(async () => {
  GlobalRegistrator.register();
  realResizeObserver = Reflect.get(globalThis, "ResizeObserver");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  naturalPx = 120;
  chromePx = 0;
  reads = [];
  Reflect.set(globalThis, "ResizeObserver", FakeResizeObserver);
  spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = this.hasAttribute("data-box");
    reads.push({ box, inline: this.style.height });
    const inline = Number.parseFloat(this.style.height);
    const laidOutPx = box ? naturalPx + chromePx : naturalPx;
    const height = Number.isNaN(inline) ? laidOutPx : inline;
    return DOMRect.fromRect({ width: 600, height });
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  observers.clear();
  document.body.innerHTML = "";
  mock.restore();
});

afterAll(async () => {
  Reflect.set(globalThis, "ResizeObserver", realResizeObserver);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Reply({ live }: { readonly live: boolean }) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  useMeasuredHeight(box, { content, holding: live });
  return (
    <div ref={box} data-box="">
      <div ref={content} />
    </div>
  );
}

function Morph({ step }: { readonly step: number }) {
  const box = useRef<HTMLDivElement | null>(null);
  useMeasuredHeight(box, { morphKey: step });
  return <div ref={box} data-box="" />;
}

function Opening() {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  useMeasuredHeight(box, { content, fromZero: true });
  return (
    <div ref={box} data-box="">
      <div ref={content} />
    </div>
  );
}

const mount = async (node: React.ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return container.querySelector<HTMLElement>("[data-box]");
};

const rerender = (node: React.ReactNode) => act(async () => root?.render(node));

const resize = () =>
  act(async () => {
    for (const notify of observers) notify();
  });

const settleFrames = async (box: HTMLElement | null) => {
  let nowMs = performance.now();
  let last = "";
  for (let frame = 0; frame < 120; frame += 1) {
    await act(async () => {
      nowMs += 1000 / 60;
      processFrame(nowMs);
    });
    if (frame > 2 && box?.style.height === last) return;
    last = box?.style.height ?? "";
  }
};

// Motion's frame loop never ticks here once another test file loaded it before the DOM, so these
// tests stop where a spring would start. E2E 61 and 69 cover the eased heights and the release.
describe("useMeasuredHeight following its content", () => {
  test("pins a live box at its laid-out height without a clip, so focus rings at its edges show", async () => {
    const box = await mount(<Reply live />);

    expect(box?.style.height).toBe("120px");
    expect(box?.style.overflowY).toBe("");
  });

  test("clears the inline height and clip once the box is no longer live", async () => {
    const box = await mount(<Reply live />);

    await rerender(<Reply live={false} />);

    expect(box?.style.height).toBe("");
    expect(box?.style.overflowY).toBe("");
  });

  test("keeps the pinned height while the content grows, so the spring starts from it", async () => {
    const box = await mount(<Reply live />);

    naturalPx = 200;
    await resize();

    const pinnedPx = Number.parseFloat(box?.style.height ?? "");
    expect(pinnedPx).toBeGreaterThanOrEqual(120);
    expect(pinnedPx).toBeLessThanOrEqual(200);
    expect(box?.style.overflowY).toBe("clip");
  });

  test("leaves a box that is not live without inline styles", async () => {
    const box = await mount(<Reply live={false} />);

    expect(box?.style.height).toBe("");
    expect(box?.style.overflowY).toBe("");
  });
});

describe("useMeasuredHeight reading layout", () => {
  test("mounts a box without reading its layout", async () => {
    await mount(
      <>
        <Reply live={false} />
        <Morph step={1} />
      </>,
    );

    expect(reads).toEqual([]);
  });

  test("measures a pinned box off its content as it grows, never unpinning it to measure", async () => {
    const box = await mount(<Reply live />);
    reads = [];

    for (const px of [160, 200, 260]) {
      naturalPx = px;
      await resize();
    }

    expect(reads.filter((read) => read.box)).toEqual([]);
    expect(box?.style.height).not.toBe("");
  });

  test("keeps the box's own padding on top of its content's height while pinned", async () => {
    MotionGlobalConfig.useManualTiming = true;
    try {
      chromePx = 10;
      const box = await mount(<Reply live />);
      expect(box?.style.height).toBe("130px");

      naturalPx = 200;
      await resize();
      await settleFrames(box);

      expect(box?.style.height).toBe("210px");
    } finally {
      MotionGlobalConfig.useManualTiming = false;
    }
  });
});

describe("useMeasuredHeight morphing on a key", () => {
  test("starts a height change from the last painted height, clipped", async () => {
    const box = await mount(<Morph step={1} />);
    await resize();

    naturalPx = 300;
    await rerender(<Morph step={2} />);

    const startPx = Number.parseFloat(box?.style.height ?? "");
    expect(startPx).toBeGreaterThanOrEqual(120);
    expect(startPx).toBeLessThan(150);
    expect(box?.style.overflowY).toBe("clip");
  });

  test("does nothing when the key changes but the height does not", async () => {
    const box = await mount(<Morph step={1} />);
    await resize();

    await rerender(<Morph step={2} />);

    expect(box?.style.height).toBe("");
    expect(box?.style.overflowY).toBe("");
  });
});

describe("useMeasuredHeight opening from zero", () => {
  test("eases on to content that grew before its resize was observed instead of releasing it at once", async () => {
    MotionGlobalConfig.useManualTiming = true;
    try {
      const box = await mount(<Opening />);
      const painted: Array<string> = [];
      let nowMs = performance.now();
      const step = () =>
        act(async () => {
          nowMs += 1000 / 60;
          processFrame(nowMs);
          painted.push(box?.style.height ?? "");
        });
      for (let frame = 0; frame < 6; frame += 1) await step();

      naturalPx = 300;
      for (let frame = 0; frame < 120 && box?.style.height !== ""; frame += 1) await step();

      const lastPaintedPx = Number.parseFloat(painted.at(-2) ?? "");
      expect(box?.style.height).toBe("");
      expect(lastPaintedPx).toBeGreaterThan(299);
    } finally {
      MotionGlobalConfig.useManualTiming = false;
    }
  });
});
