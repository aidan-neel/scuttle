import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  type HighlightJobMessage,
  type HighlightResultMessage,
  MAX_HIGHLIGHT_CHARS,
} from "../../../src/components/thread/codeHighlightProtocol.ts";
import { CodeBlock } from "../../../src/components/thread/MarkdownCodeBlock.tsx";

type ClientModule = typeof import("react-dom/client");

const posted: HighlightJobMessage[] = [];
const workers: FakeWorker[] = [];

class FakeWorker {
  onmessage: ((event: MessageEvent<HighlightResultMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  constructor() {
    workers.push(this);
  }
  postMessage(message: HighlightJobMessage) {
    posted.push(message);
  }
  terminate() {}
}

const observed = new Map<Element, (records: Array<Partial<IntersectionObserverEntry>>) => void>();

class FakeIntersectionObserver {
  constructor(
    private readonly callback: (records: Array<Partial<IntersectionObserverEntry>>) => void,
  ) {}
  observe(target: Element) {
    observed.set(target, this.callback);
  }
  unobserve(target: Element) {
    observed.delete(target);
  }
  disconnect() {}
}

const swaps: Array<[string, unknown]> = [];
let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  for (const [name, value] of [
    ["Worker", FakeWorker],
    ["IntersectionObserver", FakeIntersectionObserver],
  ] as const) {
    swaps.push([name, Reflect.get(globalThis, name)]);
    Reflect.set(globalThis, name, value);
  }
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  posted.length = 0;
  observed.clear();
});

afterAll(async () => {
  for (const [name, value] of swaps) Reflect.set(globalThis, name, value);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (code: string, streaming: boolean) => {
  if (root === null) {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  await act(async () => root?.render(<CodeBlock code={code} lang="ts" streaming={streaming} />));
};

const pre = () => {
  const element = document.querySelector("pre");
  if (element === null) throw new Error("expected a pre");
  return element;
};

const scrollNear = () =>
  act(async () => {
    const element = pre();
    observed.get(element)?.([{ isIntersecting: true, target: element }]);
  });

const answer = (job: HighlightJobMessage | undefined) =>
  act(async () => {
    if (job === undefined) throw new Error("expected a posted job");
    workers.at(-1)?.onmessage?.(
      new MessageEvent("message", {
        data: { id: job.id, lines: [[{ content: job.request.code, color: "#ff0000" }]] },
      }),
    );
  });

const coloredSpans = () => pre().querySelectorAll("span[style]").length;

describe("CodeBlock highlighting", () => {
  test("sends no worker job while the block streams and one once it settles near the viewport", async () => {
    await render("const streamed = 1;", true);
    await render("const streamed = 12;", true);
    expect(observed.size).toBe(0);
    expect(posted).toHaveLength(0);

    await render("const streamed = 123;", false);
    expect(posted).toHaveLength(0);
    await scrollNear();
    expect(posted.map((job) => job.request)).toEqual([
      { code: "const streamed = 123;", lang: "typescript", mode: "dark" },
    ]);

    await answer(posted[0]);
    expect(coloredSpans()).toBe(1);
    expect(pre().textContent).toBe("const streamed = 123;");
  });

  test("keeps an off-screen block plain and asks nothing until it nears the viewport", async () => {
    await render("const offscreen = true;", false);
    expect(posted).toHaveLength(0);
    expect(coloredSpans()).toBe(0);

    await scrollNear();
    expect(posted).toHaveLength(1);
  });

  test("renders a block it has seen before highlighted on the first paint with no worker job", async () => {
    await render("const revisit = 1;", false);
    await scrollNear();
    await answer(posted[0]);
    await act(async () => root?.unmount());
    root = null;
    posted.length = 0;

    await render("const revisit = 1;", false);
    expect(coloredSpans()).toBe(1);
    expect(observed.size).toBe(0);
    expect(posted).toHaveLength(0);
  });

  test("ignores a reply that lands after the code changed", async () => {
    await render("const before = 1;", false);
    await scrollNear();
    const stale = posted[0];
    await render("const after = 2;", false);

    await answer(stale);
    expect(coloredSpans()).toBe(0);
    expect(pre().textContent).toBe("const after = 2;");
  });

  test("keeps a block longer than MAX_HIGHLIGHT_CHARS plain without observing or asking the worker", async () => {
    const line = "const oversized = 1;\n";
    const code = line.repeat(Math.ceil((MAX_HIGHLIGHT_CHARS + 1) / line.length));
    await render(code, false);
    await scrollNear();

    expect(observed.size).toBe(0);
    expect(posted).toHaveLength(0);
    expect(coloredSpans()).toBe(0);
    expect(pre().textContent).toBe(code);
  });
});
