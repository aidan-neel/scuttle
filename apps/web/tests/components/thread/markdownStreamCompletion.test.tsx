import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";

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

describe("MarkdownView stream completion", () => {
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
