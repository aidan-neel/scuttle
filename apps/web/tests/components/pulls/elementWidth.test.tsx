import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import { fitsSplit, useElementWidth } from "../../../src/components/pulls/pullDetailWidth.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let resize: ((px: number) => void) | null = null;
const original = globalThis.ResizeObserver;

class ManualResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resize = (px) => {
      const entry = { borderBoxSize: [{ inlineSize: px, blockSize: 0 }] };
      callback([entry as unknown as ResizeObserverEntry], this);
    };
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  globalThis.ResizeObserver = ManualResizeObserver;
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  resize = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  globalThis.ResizeObserver = original;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderWidth = async (exact: boolean) => {
  const seen: Array<number | null> = [];
  function Probe() {
    const ref = useRef<HTMLDivElement>(null);
    seen.push(useElementWidth(ref, exact ? undefined : fitsSplit));
    return <div ref={ref} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Probe />));

  return seen;
};

// React may render the same state twice on its first update, so compare the widths rendered.
const renderedAfter = (seen: ReadonlyArray<number | null>, start: number) =>
  seen.slice(start).filter((width, index, all) => index === 0 || all[index - 1] !== width);

const resizeTo = async (...widths: ReadonlyArray<number>) => {
  for (const px of widths) await act(async () => resize?.(px));
};

describe("useElementWidth", () => {
  test("re-renders on every width while the exact width is read", async () => {
    const seen = await renderWidth(true);
    const before = seen.length;

    await resizeTo(900, 901, 902);

    expect(renderedAfter(seen, before)).toEqual([900, 901, 902]);
  });

  test("re-renders only when the split fit flips while nothing reads the exact width", async () => {
    const seen = await renderWidth(false);
    const before = seen.length;

    await resizeTo(900, 901, 902, 700, 701, 900);

    expect(renderedAfter(seen, before)).toEqual([700, 900]);
  });
});
