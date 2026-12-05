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

describe("ImageGalleryLightbox layout", () => {
  test("sizes the wrapper and body from their content so WebKit cannot collapse them to zero", async () => {
    const { dialog, wrapper, header, body } = await openLightbox([remote("shot.png")]);

    expect(classesOf(dialog)).toContain("h-fit");
    expect(wrapper.parentElement?.getAttribute("role")).toBe("dialog");
    expect(classesOf(wrapper)).toEqual(expect.arrayContaining(["flex-auto", "min-h-0"]));
    expect(classesOf(wrapper)).not.toContain("flex-1");
    expect(classesOf(header)).toContain("shrink-0");
    expect(classesOf(body)).toEqual(
      expect.arrayContaining(["flex-auto", "min-h-0", "overflow-hidden"]),
    );
    expect(classesOf(body)).not.toContain("flex-1");
  });

  test("caps the image to the room left below the header", async () => {
    const { body } = await openLightbox([remote("shot.png")]);
    const image = body.querySelector("img");

    expect(image?.getAttribute("alt")).toBe("shot.png");
    expect(classesOf(image)).toContain("max-h-[calc(100dvh-8rem)]");
    expect(classesOf(image)).toContain("max-w-full");
  });

  test("keeps the paging buttons inside the clipped body", async () => {
    const { body } = await openLightbox([remote("one.png"), remote("two.png")]);
    const previous = body.querySelector('button[aria-label="Previous image"]');
    const next = body.querySelector('button[aria-label="Next image"]');

    expect(classesOf(previous)).toContain("absolute");
    expect(classesOf(next)).toContain("absolute");
    expect(classesOf(body)).toContain("relative");
  });
});
