import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { GalleryImage } from "../../../src/components/thread/markdownImages.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type GalleryModule = typeof import("../../../src/components/thread/MarkdownImageGallery.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;

const DIAGRAM: GalleryImage = {
  source: { kind: "remote", url: "https://example.com/diagram.png" },
  alt: "A very long diagram caption that must never wrap one character per line",
  name: "diagram.png",
};
const NO_ALT: GalleryImage = {
  source: { kind: "remote", url: "https://example.com/plain.png" },
  alt: "",
  name: "plain.png",
};

class FakeClipboardItem {
  static instances: FakeClipboardItem[] = [];
  readonly data: Record<string, Blob>;

  constructor(data: Record<string, Blob>) {
    this.data = data;
    FakeClipboardItem.instances.push(this);
  }
}

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let gallery: GalleryModule;
let root: Root | null = null;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  gallery = await import("../../../src/components/thread/MarkdownImageGallery.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
  FakeClipboardItem.instances = [];
  Reflect.deleteProperty(globalThis, "ClipboardItem");
  Reflect.deleteProperty(navigator, "clipboard");
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const classesOf = (element: Element | null | undefined) => {
  if (!element) throw new Error("Expected an element");
  return element.getAttribute("class")?.split(/\s+/) ?? [];
};

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`Expected ${selector} to be rendered`);
  return element;
};

const servePng = () => {
  globalThis.fetch = Object.assign(
    async () =>
      new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        headers: { "content-type": "image/png" },
      }),
    { preconnect: realFetch.preconnect },
  );
};

const installClipboard = () => {
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: FakeClipboardItem,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { write: async () => undefined, writeText: async () => undefined },
    configurable: true,
  });
};

describe("single embedded image layout while loading", () => {
  test("reserves width for the image and caption before the image loads", async () => {
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);

    const card = find('[data-image-card="single"]');
    const image = find('[data-image-card="single"] img');
    const caption = find("[data-image-caption]");

    expect(classesOf(find('[data-image-card-wrap="single"]'))).toContain("min-w-[min(16rem,100%)]");
    expect(classesOf(card)).toContain("w-full");
    expect(classesOf(image)).toContain("h-40");
    expect(classesOf(image)).toContain("w-64");
    expect(image.hasAttribute("data-image-loading")).toBe(true);
    expect(classesOf(caption)).toEqual(expect.arrayContaining(["w-0", "min-w-full"]));
  });

  test("drops the placeholder sizing after load but keeps the caption floor for narrow images", async () => {
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);
    const image = find<HTMLImageElement>('[data-image-card="single"] img');

    await act(async () => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });
    await settle();

    const loaded = find('[data-image-card="single"] img');
    expect(classesOf(loaded)).not.toContain("h-40");
    expect(classesOf(loaded)).not.toContain("w-64");
    expect(loaded.hasAttribute("data-image-loading")).toBe(false);
    expect(classesOf(find('[data-image-card-wrap="single"]'))).toContain("min-w-[min(16rem,100%)]");
  });

  test("shows the fallback instead of a collapsed card when the image fails", async () => {
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);
    const image = find<HTMLImageElement>('[data-image-card="single"] img');

    await act(async () => {
      image.dispatchEvent(new Event("error", { bubbles: true }));
    });
    await settle();

    expect(document.querySelector('[data-image-card="single"] img')).toBeNull();
    expect(find("[data-image-fallback]").textContent).toBe(`${DIAGRAM.alt} (diagram.png)`);
    expect(classesOf(find("[data-image-fallback] > span:last-child"))).toContain("wrap-anywhere");
    expect(document.querySelector("[data-image-actions]")).toBeNull();
  });

  test("does not force a caption floor on a single image without a caption", async () => {
    await mount(<gallery.MarkdownImages images={[NO_ALT]} />);

    const card = find('[data-image-card-wrap="single"]');
    expect(classesOf(card)).not.toContain("min-w-[min(16rem,100%)]");
    expect(document.querySelector("[data-image-caption]")).toBeNull();
  });
});

describe("image card quick actions", () => {
  test("renders hover actions as siblings of the preview button, never nested inside it", async () => {
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);

    const wrap = find('[data-image-card-wrap="single"]');
    const card = find<HTMLButtonElement>('[data-image-card="single"]');
    const actions = find("[data-image-actions]");
    const copy = find('button[aria-label="Copy image"]');
    const save = find('button[aria-label="Save image"]');

    expect(wrap.contains(card)).toBe(true);
    expect(wrap.contains(actions)).toBe(true);
    expect(card.contains(actions)).toBe(false);
    expect(card.querySelectorAll("button")).toHaveLength(0);
    expect(actions.contains(copy)).toBe(true);
    expect(actions.contains(save)).toBe(true);
    expect(classesOf(wrap)).toEqual(expect.arrayContaining(["group/image", "relative"]));
    expect(classesOf(actions)).toEqual(
      expect.arrayContaining([
        "opacity-0",
        "group-hover/image:opacity-100",
        "group-focus-within/image:opacity-100",
      ]),
    );
  });

  test("copies the image without opening the lightbox", async () => {
    servePng();
    installClipboard();
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);

    await act(async () => {
      find<HTMLButtonElement>('button[aria-label="Copy image"]').click();
    });
    await settle();

    expect(FakeClipboardItem.instances).toHaveLength(1);
    expect(Object.keys(FakeClipboardItem.instances[0]?.data ?? {})).toEqual(["image/png"]);
    expect(find('button[aria-label="Copy image"]').getAttribute("title")).toBe("Copied");
    expect(document.querySelector("[data-image-lightbox]")).toBeNull();
  });

  test("saves the image without opening the lightbox", async () => {
    servePng();
    const anchorClick = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(noop);
    await mount(<gallery.MarkdownImages images={[DIAGRAM]} />);

    await act(async () => {
      find<HTMLButtonElement>('button[aria-label="Save image"]').click();
    });
    await settle();
    const downloads = anchorClick.mock.contexts.map(
      (anchor) => (anchor as HTMLAnchorElement).download,
    );
    anchorClick.mockRestore();

    expect(downloads).toEqual(["diagram.png"]);
    expect(find('button[aria-label="Save image"]').getAttribute("title")).toBe("Saved");
    expect(document.querySelector("[data-image-lightbox]")).toBeNull();
  });

  test("shows quick actions on tiles too", async () => {
    await mount(
      <gallery.MarkdownImages
        images={[
          DIAGRAM,
          { ...NO_ALT, source: { kind: "remote", url: "https://example.com/b.png" } },
        ]}
      />,
    );

    expect(document.querySelectorAll('[data-image-card-wrap="tile"]')).toHaveLength(2);
    expect(document.querySelectorAll("[data-image-actions]")).toHaveLength(2);
    expect(find('[data-image-card="tile"] [data-image-caption]')).not.toBeNull();
  });
});

describe("image grid layout", () => {
  const tileImage = (name: string, alt: string): GalleryImage => ({
    source: { kind: "remote", url: `https://example.com/${name}` },
    alt,
    name,
  });

  test("keeps three captioned tiles inside their own grid cells", async () => {
    const images = [
      tileImage("a.png", DIAGRAM.alt),
      tileImage("b.png", "Variant B with another long caption"),
      tileImage("c.png", "Variant C"),
    ];
    await mount(<gallery.MarkdownImages images={images} />);

    const grid = find('[data-image-grid="3"]');
    expect(classesOf(grid)).toEqual(expect.arrayContaining(["grid", "grid-cols-2"]));
    const wraps = [...document.querySelectorAll('[data-image-card-wrap="tile"]')];
    const cards = [...document.querySelectorAll('[data-image-card="tile"]')];
    expect(wraps).toHaveLength(3);
    expect(wraps.every((wrap) => wrap.parentElement === grid)).toBe(true);
    for (const wrap of wraps) expect(classesOf(wrap)).toContain("min-w-0");
    for (const card of cards)
      expect(classesOf(card)).toEqual(expect.arrayContaining(["w-full", "min-w-0"]));
  });

  test("clamps tile captions to two lines and keeps the full text in the title", async () => {
    await mount(<gallery.MarkdownImages images={[DIAGRAM, NO_ALT]} />);

    const caption = find('[data-image-card="tile"] [data-image-caption]');
    expect(classesOf(caption)).not.toContain("truncate");
    expect(classesOf(caption.firstElementChild)).toEqual(
      expect.arrayContaining(["line-clamp-2", "wrap-anywhere"]),
    );
    expect(caption.textContent).toBe(DIAGRAM.alt);
    expect(caption.getAttribute("title")).toBe(DIAGRAM.alt);
  });
});
