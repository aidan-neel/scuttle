import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { CodeBlock } from "../../../src/components/thread/MarkdownCodeBlock.tsx";
import { buildSandboxSrcDoc } from "../../../src/components/viz/VizSandboxFrame.tsx";

type ClientModule = typeof import("react-dom/client");

const CODE = 'const policy = Schedule.exponential("250 millis");\nreturn task;';

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const stubClipboard = (writeText: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

const renderBlock = async (lang?: string) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<CodeBlock code={CODE} lang={lang} streaming />));
  const button = container.querySelector("button");
  if (button === null) throw new Error("The code block rendered no copy button");
  return { container, button };
};

describe("CodeBlock", () => {
  test("sets the language into an unfilled outline frame with an icon-only copy button", async () => {
    const { container, button } = await renderBlock("ts");
    const caption = container.querySelector("figcaption");
    const pre = container.querySelector("pre");

    expect(caption?.textContent).toBe("ts");
    expect(button.getAttribute("aria-label")).toBe("Copy code");
    expect(button.textContent).toBe("");
    expect(pre?.textContent).toBe(CODE);
    expect(pre?.className).toContain("overflow-x-auto");
    for (const frame of [container.querySelector("figure"), caption, pre]) {
      expect(frame?.className).not.toMatch(/\bbg-/);
    }
  });

  test("labels a block without a language as text", async () => {
    const { container } = await renderBlock();
    expect(container.querySelector("figcaption")?.textContent).toBe("text");
  });

  test("copies the exact source and confirms it in the button label", async () => {
    const writeText = mock(async (_text: string) => undefined);
    stubClipboard(writeText);
    const { button } = await renderBlock("ts");

    await act(async () => button.click());

    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(button.getAttribute("aria-label")).toBe("Copied");
  });

  test("reports a rejected clipboard write instead of throwing", async () => {
    stubClipboard(async () => Promise.reject(new Error("denied")));
    const { button } = await renderBlock("ts");

    await act(async () => button.click());

    expect(button.getAttribute("aria-label")).toBe("Copy failed");
  });
});

type Widths = { readonly scroll: number; readonly client: number };

const widths = { scroll: 0, client: 0, reads: 0 };
const restoreWidths = () => {
  Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
};

const stubWidths = (next: Widths) => {
  widths.scroll = next.scroll;
  widths.client = next.client;
  widths.reads = 0;
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: () => {
      widths.reads += 1;
      return widths.scroll;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => widths.client,
  });
};

const resizeCallbacks: Array<() => void> = [];
const originalResizeObserver = globalThis.ResizeObserver;

class StubResizeObserver {
  constructor(callback: () => void) {
    resizeCallbacks.push(callback);
  }
  observe() {}
  disconnect() {}
}

/** The browser's first layout, which reports every observed box once. */
const layOut = () => act(async () => resizeCallbacks.forEach((notify) => notify()));

const withResizeObserver = () =>
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: StubResizeObserver,
  });

describe("CodeBlock keyboard scrolling", () => {
  afterEach(() => {
    restoreWidths();
    resizeCallbacks.length = 0;
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: originalResizeObserver,
    });
  });

  test("makes an overflowing pre a labelled tab stop", async () => {
    withResizeObserver();
    stubWidths({ scroll: 900, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();
    const pre = container.querySelector("pre");

    expect(pre?.getAttribute("tabindex")).toBe("0");
    expect(pre?.getAttribute("aria-label")).toBe("Code, scroll horizontally");
    expect(pre?.className).toContain("focus-visible:shadow-[var(--shadow-focus)]");
  });

  test("keeps a block that fits out of the tab order", async () => {
    withResizeObserver();
    stubWidths({ scroll: 300, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();

    expect(container.querySelector("pre")?.hasAttribute("tabindex")).toBe(false);
  });

  test("adds the tab stop when a resize makes the block overflow", async () => {
    withResizeObserver();
    stubWidths({ scroll: 300, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();

    stubWidths({ scroll: 900, client: 300 });
    await layOut();

    expect(container.querySelector("pre")?.getAttribute("tabindex")).toBe("0");
  });

  test("reads no widths before the browser lays the block out", async () => {
    withResizeObserver();
    stubWidths({ scroll: 900, client: 300 });
    const { container } = await renderBlock("ts");

    expect(widths.reads).toBe(0);
    expect(container.querySelector("pre")?.hasAttribute("tabindex")).toBe(false);
  });

  test("skips measuring while code streams in and measures once it settles", async () => {
    withResizeObserver();
    stubWidths({ scroll: 300, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();
    const longer = `${CODE}\nconst wide = "${"x".repeat(200)}";`;

    stubWidths({ scroll: 900, client: 300 });
    await act(async () => root?.render(<CodeBlock code={longer} lang="ts" streaming />));
    expect(widths.reads).toBe(0);
    expect(container.querySelector("pre")?.hasAttribute("tabindex")).toBe(false);

    await act(async () => root?.render(<CodeBlock code={longer} lang="ts" />));
    expect(container.querySelector("pre")?.getAttribute("tabindex")).toBe("0");
  });

  test("scrolls an overflowing block sideways on arrow keys and leaves other keys alone", async () => {
    withResizeObserver();
    stubWidths({ scroll: 900, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();
    const pre = container.querySelector("pre");
    if (pre === null) throw new Error("expected a pre");
    const scrollBy = mock((_options?: ScrollToOptions) => {});
    pre.scrollBy = scrollBy as typeof pre.scrollBy;

    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      pre.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(press("ArrowRight")).toBe(true);
    expect(press("ArrowLeft")).toBe(true);
    expect(press("ArrowDown")).toBe(false);
    expect(scrollBy.mock.calls.map(([options]) => options?.left)).toEqual([40, -40]);
  });

  test("jumps an overflowing block to its start and end on Home and End instead of the page", async () => {
    withResizeObserver();
    stubWidths({ scroll: 900, client: 300 });
    const { container } = await renderBlock("ts");
    await layOut();
    const pre = container.querySelector("pre");
    if (pre === null) throw new Error("expected a pre");
    const scrollTo = mock((_options?: ScrollToOptions) => {});
    pre.scrollTo = scrollTo as typeof pre.scrollTo;

    const press = (key: string, ctrlKey = false) => {
      const event = new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true });
      pre.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(press("End")).toBe(true);
    expect(press("Home")).toBe(true);
    expect(press("End", true)).toBe(false);
    expect(scrollTo.mock.calls.map(([options]) => options?.left)).toEqual([900, 0]);
  });
});

describe("CodeBlock while streaming", () => {
  beforeEach(() => {
    withResizeObserver();
    stubWidths({ scroll: 300, client: 300 });
  });

  afterEach(() => {
    restoreWidths();
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: originalResizeObserver,
    });
  });

  test("renders an open fence as one plain text node and splits it into lines once it closes", async () => {
    const { container } = await renderBlock("ts");
    const code = container.querySelector("pre > code");

    expect(code?.childNodes.length).toBe(1);
    expect(code?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(code?.textContent).toBe(CODE);

    await act(async () => root?.render(<CodeBlock code={CODE} lang="ts" />));

    expect(code?.children.length).toBe(CODE.split("\n").length);
    expect(code?.textContent).toBe(CODE);
  });
});

describe("CodeBlock diff rows", () => {
  beforeEach(() => {
    withResizeObserver();
    stubWidths({ scroll: 300, client: 300 });
  });

  afterEach(() => {
    restoreWidths();
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: originalResizeObserver,
    });
  });

  test("tints added and removed lines as full-width rows and leaves context and file headers plain", async () => {
    const diff = "--- a/file.ts\n+++ b/file.ts\n-old line\n+new line\n context";
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(<CodeBlock code={diff} lang="diff" />));
    const rows = [...(container.querySelectorAll("pre > code > span") ?? [])];
    const classes = rows.map((row) => row.className);

    expect(classes[0]).toBe("");
    expect(classes[1]).toBe("");
    expect(classes[2]).toContain("bg-(--diff-remove-bg)");
    expect(classes[2]).toContain("text-(--diff-remove-fg)");
    expect(classes[3]).toContain("bg-(--diff-add-bg)");
    expect(classes[3]).toContain("text-(--diff-add-fg)");
    expect(classes[4]).toBe("");
    for (const row of [rows[2], rows[3]]) {
      expect(row?.className).toContain("min-w-[calc(100%_+_2rem)]");
      expect(row?.className).toContain("w-max");
    }
  });
});

describe("sandbox code blocks", () => {
  test("frame pre with a 1px outline and draw no inline-code stripes behind its lines", () => {
    const doc = buildSandboxSrcDoc("<pre><code>a\nb</code></pre>", {
      appearance: "dark",
      tokens: {},
    });
    const css = doc.slice(doc.indexOf("<style>"), doc.indexOf("</style>"));

    expect(css).toContain("pre{");
    expect(css).toMatch(/pre\{[^}]*border:1px solid var\(--color-edge\)/);
    expect(css).toMatch(/pre\{[^}]*background:transparent/);
    expect(css).toMatch(/pre code\{[^}]*padding:0[^}]*background:none/);
  });
});
