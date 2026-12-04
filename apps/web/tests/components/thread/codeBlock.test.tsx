import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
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
