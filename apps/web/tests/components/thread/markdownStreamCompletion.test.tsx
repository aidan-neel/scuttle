import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MarkdownView, MessageMarkdown } from "../../../src/components/thread/MarkdownView.tsx";
import { initRenderMode, resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;
let revealed: Array<Element> = [];
let originalAnimate: typeof Element.prototype.animate;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  originalAnimate = Element.prototype.animate;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  revealed = [];
  Element.prototype.animate = originalAnimate;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const recordReveals = () => {
  Element.prototype.animate = function (this: Element, ...args) {
    revealed.push(this);
    return originalAnimate.apply(this, args);
  };
};

const mount = async (content: string, streaming: boolean) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<MarkdownView content={content} streaming={streaming} />));

  return container;
};

const rerender = async (content: string, streaming: boolean) => {
  await act(async () => root?.render(<MarkdownView content={content} streaming={streaming} />));
};

const REPLY = "First paragraph of the reply.\n\nSecond paragraph, still streaming";

describe("whole message arrivals", () => {
  const render = async (content: string) => {
    root ??= client.createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root?.render(<MessageMarkdown content={content} />));
  };

  test("animates only new messages and staggers a batch in reading order", async () => {
    const delays: number[] = [];
    Element.prototype.animate = function (this: Element, ...args) {
      const options = args[1];
      if (typeof options === "object") delays.push(options.delay ?? 0);
      revealed.push(this);
      return originalAnimate.apply(this, args);
    };
    await render("");
    await render("First.");
    await render("First.\n\nSecond.\n\nThird.");
    await render("First.\n\nSecond.\n\nThird.");
    expect(revealed.map((node) => node.textContent)).toEqual(["First.", "Second.", "Third."]);
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBe(0);
    expect(delays[2]).toBeGreaterThan(0);
  });

  test("opens history without replaying it and skips motion when reduced", async () => {
    recordReveals();
    await render("Previous message.");
    expect(revealed).toHaveLength(0);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    Object.defineProperty(media, "matches", { value: true });
    const query = spyOn(window, "matchMedia").mockReturnValue(media);
    try {
      await render("Previous message.\n\nNew message.");
      expect(document.querySelectorAll("p")).toHaveLength(2);
      expect(revealed).toHaveLength(0);
    } finally {
      query.mockRestore();
    }
  });
});

describe("MarkdownView stream completion", () => {
  test("keeps text already shown when hardware smoothing starts mid-stream", async () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    try {
      Reflect.set(HTMLCanvasElement.prototype, "getContext", () => ({ getExtension: () => null }));
      const container = await mount("First", true);
      await rerender(REPLY, true);
      const before = container.textContent;
      expect(before).toContain("Second paragraph");

      await act(async () => initRenderMode());
      expect(container.textContent).toBe(before);
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      resetRenderModeCache();
    }
  });

  test("keeps the same body and block nodes when a streamed reply completes", async () => {
    const container = await mount(REPLY, true);
    const body = container.firstElementChild;
    const paragraphs = [...container.querySelectorAll("p")];

    await rerender(REPLY, false);

    const after = [...container.querySelectorAll("p")];
    expect(container.firstElementChild === body).toBe(true);
    expect(after.length).toBe(2);
    expect(after.every((node, index) => node === paragraphs[index])).toBe(true);
  });

  test("reveals a block that arrives after the body first rendered", async () => {
    recordReveals();
    const container = await mount("First paragraph of the reply.", true);
    expect(revealed.length).toBe(0);

    await rerender(REPLY, false);

    const second = container.querySelectorAll("p")[1];
    expect(second?.textContent).toBe("Second paragraph, still streaming");
    expect(revealed.length).toBe(1);
    expect(revealed[0] === second).toBe(true);
  });

  test("does not reveal the blocks a finished message mounts with", async () => {
    recordReveals();
    await mount(REPLY, false);

    expect(revealed.length).toBe(0);
  });
});

describe("bot message bubbles", () => {
  test("keeps lists with their lead-ins as a reply streams and settles", async () => {
    const content =
      "Found two issues.\n\nDetails\n\n- First\n- Second\n\nTwo questions\n\n1. Where?\n2. When?";
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    const show = async (text: string, streaming: boolean) => {
      await act(async () =>
        root?.render(<MarkdownView content={text} streaming={streaming} bubbles />),
      );

      return [...container.querySelectorAll("[data-message-bubble]")];
    };

    const initial = await show("Found two issues.\n\nDetails", true);
    expect(initial).toHaveLength(2);

    const live = await show(content, true);
    expect(live).toHaveLength(3);
    expect(live[1] === initial[1]).toBe(true);
    expect(live[1]?.querySelectorAll("ul li")).toHaveLength(2);
    expect(live[2]?.querySelectorAll("ol li")).toHaveLength(2);

    const settled = await show(content, false);
    expect(settled).toHaveLength(3);
    expect(settled.every((node, index) => node === live[index])).toBe(true);
  });

  test("ordinary thread lists remain document blocks", async () => {
    const container = await mount("Details\n\n- First\n- Second", false);
    expect(container.querySelector("[data-message-bubble]")).toBeNull();
    expect(container.querySelectorAll("p + ul li")).toHaveLength(2);
  });
});
