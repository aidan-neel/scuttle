import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { GalleryImage } from "../../../src/components/thread/markdownImages.ts";
import type { OpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type LightboxModule = typeof import("../../../src/components/thread/ImageGalleryLightbox.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;
const NO_OPENER: OpenerReturnFocus = { popupRef: { current: null }, finalFocus: () => true };

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let ImageGalleryLightbox: LightboxModule["ImageGalleryLightbox"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ ImageGalleryLightbox } =
    await import("../../../src/components/thread/ImageGalleryLightbox.tsx"));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const remote = (name: string): GalleryImage => ({
  source: { kind: "remote", url: `https://example.com/${name}` },
  alt: name,
  name,
});

const classesOf = (element: Element | null | undefined) => {
  if (!element) throw new Error("Expected an element");
  return element.getAttribute("class")?.split(/\s+/) ?? [];
};

const openLightbox = async (images: ReadonlyArray<GalleryImage>) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <ImageGalleryLightbox
        images={images}
        index={0}
        onIndexChange={noop}
        onClose={noop}
        returnFocus={NO_OPENER}
      />,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

  const dialog = document.querySelector('[role="dialog"]');
  if (dialog === null) throw new Error("Expected the lightbox dialog to be open");
  const wrapper = dialog.querySelector("[data-image-lightbox]");
  const header = wrapper?.querySelector(":scope > header");
  const body = header?.nextElementSibling;
  if (!wrapper || !header || !body) throw new Error("Expected the wrapper, header and body");

  return { dialog, wrapper, header, body };
};

const button = (scope: Element, label: string) => {
  const found = scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (found === null) throw new Error(`Expected the ${label} button`);
  return found;
};

const press = (key: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

const zoomLabel = (scope: Element) => scope.querySelector("[data-image-zoom]")?.textContent;

const sizePicture = (body: Element) => {
  const image = body.querySelector("img");
  if (image === null) throw new Error("Expected the picture");
  const sizes: ReadonlyArray<readonly [Element, string, number]> = [
    [body, "clientWidth", 1000],
    [body, "clientHeight", 600],
    [image, "offsetWidth", 1000],
    [image, "offsetHeight", 250],
    [image, "naturalWidth", 2000],
  ];
  for (const [element, name, value] of sizes)
    Object.defineProperty(element, name, { configurable: true, value });
  return image;
};

describe("ImageGalleryLightbox layout", () => {
  test("gives the picture nearly the whole window, with a set height WebKit cannot collapse", async () => {
    const { dialog, wrapper, header, body } = await openLightbox([remote("shot.png")]);

    expect(classesOf(dialog)).toEqual(
      expect.arrayContaining(["h-[calc(100dvh-2rem)]", "w-[calc(100vw-2rem)]"]),
    );
    expect(classesOf(wrapper)).toEqual(expect.arrayContaining(["flex-auto", "min-h-0"]));
    expect(classesOf(header)).toContain("shrink-0");
    expect(classesOf(body)).toEqual(
      expect.arrayContaining(["flex-1", "min-h-0", "overflow-hidden"]),
    );
    expect(classesOf(body.querySelector("img"))).toEqual(
      expect.arrayContaining(["max-h-full", "max-w-full", "object-contain"]),
    );
  });

  test("keeps paging off the picture", async () => {
    const { dialog, body } = await openLightbox([remote("one.png"), remote("two.png")]);

    expect(body.querySelector("button")).toBeNull();
    expect(dialog.querySelector("[data-image-counter]")?.textContent).toBe("1 / 2");
    button(dialog, "Previous image");
    button(dialog, "Next image");
  });

  test("shows no paging for a single picture", async () => {
    const { dialog } = await openLightbox([remote("shot.png")]);
    expect(dialog.querySelector('button[aria-label="Next image"]')).toBeNull();
  });
});

describe("ImageGalleryLightbox zoom", () => {
  test("zooms with the buttons and says how large the picture is", async () => {
    const { dialog, body } = await openLightbox([remote("shot.png")]);
    const image = sizePicture(body);
    expect(zoomLabel(dialog)).toBe("Fit");

    await act(async () => button(dialog, "Zoom in").click());
    expect(zoomLabel(dialog)).toBe("75%");
    expect(image.style.transform).toContain("scale(1.5)");

    await act(async () => button(dialog, "Zoom out").click());
    expect(zoomLabel(dialog)).toBe("Fit");
  });

  test("zooms with the keyboard, and 0 fits it again", async () => {
    const { dialog, body } = await openLightbox([remote("shot.png")]);
    sizePicture(body);

    await press("+");
    await press("+");
    expect(zoomLabel(dialog)).toBe("113%");
    await press("-");
    expect(zoomLabel(dialog)).toBe("75%");
    await press("0");
    expect(zoomLabel(dialog)).toBe("Fit");
  });
});
