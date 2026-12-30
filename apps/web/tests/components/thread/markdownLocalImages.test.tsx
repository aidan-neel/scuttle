import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { GalleryImage } from "../../../src/components/thread/markdownImages.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type GalleryModule = typeof import("../../../src/components/thread/MarkdownImageGallery.tsx");
type LightboxModule = typeof import("../../../src/components/thread/ImageGalleryLightbox.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const SHOT: GalleryImage = {
  source: { kind: "local", path: "/abs/shot.png" },
  alt: "Preview",
  name: "shot.png",
};
const SHOT_SRC = "/api/threads/thread-1/local-image?path=%2Fabs%2Fshot.png";
const SECRET: GalleryImage = {
  source: { kind: "local", path: "/abs/secret.png" },
  alt: "",
  name: "secret.png",
};

const statusRequests: string[] = [];
const realFetch = globalThis.fetch;
const fakeFetch = async (input: RequestInfo | URL) => {
  const url = String(input);
  statusRequests.push(url);
  const body = url.includes("secret.png")
    ? { kind: "unavailable", reason: "not an image" }
    : { kind: "viewable", mimeType: "image/png" };
  return Response.json(body);
};

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: typeof import("motion/react");
let gallery: GalleryModule;
let lightbox: LightboxModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  globalThis.fetch = Object.assign(fakeFetch, { preconnect: realFetch.preconnect });
  gallery = await import("../../../src/components/thread/MarkdownImageGallery.tsx");
  lightbox = await import("../../../src/components/thread/ImageGalleryLightbox.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  globalThis.fetch = realFetch;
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

describe("local images in a thread reply", () => {
  test("request the thread's local-image route from the reply card", async () => {
    const requested: Array<string | null> = [];
    const record = (event: Event) => {
      if (event.target instanceof HTMLImageElement) {
        requested.push(event.target.getAttribute("src"));
      }
    };
    document.addEventListener("error", record, true);
    document.addEventListener("load", record, true);
    try {
      await mount(
        <gallery.ImageGalleryProvider markdown="![Preview](/abs/shot.png)" threadId="thread-1">
          <gallery.MarkdownImages images={[SHOT]} />
        </gallery.ImageGalleryProvider>,
      );
    } finally {
      document.removeEventListener("error", record, true);
      document.removeEventListener("load", record, true);
    }
    expect(requested).toEqual([`${SHOT_SRC}&inside=1280x480`]);
    expect(statusRequests).toContain(
      "/api/threads/thread-1/local-image/status?path=%2Fabs%2Fshot.png",
    );
  });

  test("never request a path the server says it cannot show", async () => {
    const requested: string[] = [];
    const record = (event: Event) => {
      if (event.target instanceof HTMLImageElement) requested.push(event.target.src);
    };
    document.addEventListener("error", record, true);
    try {
      await mount(
        <gallery.ImageGalleryProvider markdown="![](/abs/secret.png)" threadId="thread-1">
          <gallery.MarkdownImages images={[SECRET]} />
        </gallery.ImageGalleryProvider>,
      );
    } finally {
      document.removeEventListener("error", record, true);
    }
    expect(requested).toEqual([]);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("[data-image-fallback]")?.textContent).toContain("secret.png");
  });

  test("open in the lightbox through the same route", async () => {
    await mount(
      <lightbox.ImageGalleryLightbox
        images={[SHOT]}
        index={0}
        threadId="thread-1"
        onIndexChange={() => undefined}
        onClose={() => undefined}
        returnFocus={{ popupRef: { current: null }, finalFocus: () => true }}
      />,
    );
    const shown = document.querySelector("[data-image-lightbox] img");
    expect(shown?.getAttribute("src")).toBe(SHOT_SRC);
  });

  test("show the fallback chip outside a thread, where no folder can serve them", async () => {
    await mount(
      <gallery.MarkdownGalleryScope markdown="![Preview](/abs/shot.png)">
        <gallery.MarkdownImages images={[SHOT]} />
      </gallery.MarkdownGalleryScope>,
    );
    expect(document.querySelector("[data-image-fallback]")?.textContent).toContain("shot.png");
    expect(document.querySelector("img")).toBeNull();
  });
});
