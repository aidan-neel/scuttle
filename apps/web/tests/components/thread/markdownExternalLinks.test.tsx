import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MarkdownView } from "../../../src/components/thread/MarkdownView.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import {
  clickLink,
  type LinkClickSpy,
  linkByText,
  spyOnLinkClicks,
} from "../../support/linkClicks.ts";

type ClientModule = typeof import("react-dom/client");

const PROBE = "http://127.0.0.1:8765/l14-link";
const DOCS = "https://example.invalid/docs";

let client: ClientModule;
let root: Root | null = null;
let spy: LinkClickSpy | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  spy?.restore();
  spy = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderMarkdown = async (content: string, desktop: boolean) => {
  spy = spyOnLinkClicks(desktop);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<MarkdownView content={content} />));

  return { container, spy };
};

describe("MarkdownView external links on desktop", () => {
  test("a plain click on an http link opens it through the desktop bridge", async () => {
    const { container, spy } = await renderMarkdown(`[Local Probe](${PROBE})`, true);

    expect(clickLink(linkByText(container, "Local Probe"))).toEqual({ native: false });
    expect(spy.bridgeOpened).toEqual([PROBE]);
  });

  test("a ⌘-click on an https link opens it through the desktop bridge", async () => {
    const { container, spy } = await renderMarkdown(`[Docs](${DOCS})`, true);

    expect(clickLink(linkByText(container, "Docs"), { metaKey: true })).toEqual({ native: false });
    expect(spy.bridgeOpened).toEqual([DOCS]);
  });

  test("never sends a javascript: link to the desktop bridge", async () => {
    const { container, spy } = await renderMarkdown("[Run me](javascript:alert(1))", true);

    clickLink(linkByText(container, "Run me"));
    expect(spy.bridgeOpened).toEqual([]);
  });

  test("leaves hash links to the browser", async () => {
    const { container, spy } = await renderMarkdown("[Top](#top)", true);

    expect(clickLink(linkByText(container, "Top"))).toEqual({ native: true });
    expect(spy.bridgeOpened).toEqual([]);
  });

  test("ignores a click that another handler already prevented", async () => {
    const { container, spy } = await renderMarkdown(`[Docs](${DOCS})`, true);
    const link = linkByText(container, "Docs");
    link.addEventListener("click", (event) => event.preventDefault());

    clickLink(link);
    expect(spy.bridgeOpened).toEqual([]);
  });

  test("ignores secondary-button clicks so the context menu still works", async () => {
    const { container, spy } = await renderMarkdown(`[Docs](${DOCS})`, true);

    expect(clickLink(linkByText(container, "Docs"), { button: 2 })).toEqual({ native: true });
    expect(spy.bridgeOpened).toEqual([]);
  });
});

describe("MarkdownView external links on the web", () => {
  test("keeps the native new-tab navigation for http links", async () => {
    const { container } = await renderMarkdown(`[Local Probe](${PROBE})`, false);
    const link = linkByText(container, "Local Probe");

    expect(link.target).toBe("_blank");
    expect(link.relList.contains("noreferrer")).toBe(true);
    expect(clickLink(link)).toEqual({ native: true });
  });

  test("keeps native navigation for ⌘-clicks", async () => {
    const { container } = await renderMarkdown(`[Docs](${DOCS})`, false);

    expect(clickLink(linkByText(container, "Docs"), { metaKey: true })).toEqual({ native: true });
  });
});
