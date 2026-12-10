import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { DesktopBridge } from "@scuttle/contracts";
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

class FakeClipboardItem {
  static instances: FakeClipboardItem[] = [];
  readonly data: Record<string, Blob>;

  constructor(data: Record<string, Blob>) {
    this.data = data;
    FakeClipboardItem.instances.push(this);
  }
}

let client: ClientModule;
let motion: MotionModule;
let ImageGalleryLightbox: LightboxModule["ImageGalleryLightbox"];
let root: Root | null = null;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  await import(ISO_LAYOUT_EFFECT);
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
  globalThis.fetch = realFetch;
  FakeClipboardItem.instances = [];
  Reflect.deleteProperty(globalThis, "ClipboardItem");
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(window, "scuttleDesktop");
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const remote = (name = "shot.png"): GalleryImage => ({
  source: { kind: "remote", url: `https://example.com/${name}` },
  alt: name,
  name,
});

const servePng = () => {
  globalThis.fetch = Object.assign(
    async () =>
      new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        headers: { "content-type": "image/png" },
      }),
    { preconnect: realFetch.preconnect },
  );
};

const installBridge = () => {
  const opened: string[] = [];
  const bridge: DesktopBridge = {
    getDesktopInfo: async () => ({ platform: "darwin", appVersion: "0.0.0", serverUrl: "" }),
    openExternal: async (url) => {
      opened.push(url);
    },
  };
  Object.defineProperty(window, "scuttleDesktop", { value: bridge, configurable: true });

  return opened;
};

const installClipboard = (write?: () => Promise<void>) => {
  const texts: string[] = [];
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: FakeClipboardItem,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: {
      write: write ?? (async () => undefined),
      writeText: async (text: string) => {
        texts.push(text);
      },
    },
    configurable: true,
  });

  return texts;
};

const openLightbox = async (image: GalleryImage) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <ImageGalleryLightbox
        images={[image]}
        index={0}
        onIndexChange={noop}
        onClose={noop}
        returnFocus={NO_OPENER}
      />,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
};

const press = async (label: string) => {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (button === null) throw new Error(`Expected the ${label} button`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  return button;
};

const statusText = () => document.querySelector('[role="status"]')?.textContent;

describe("ImageGalleryLightbox image actions", () => {
  test("offers copy, save, copy-link, and open-in-browser for a remote image", async () => {
    await openLightbox(remote());

    for (const label of [
      "Copy image",
      "Download image",
      "Copy image link",
      "Open image in browser",
    ]) {
      const button = document.querySelector(`button[aria-label="${label}"]`);
      expect(button).not.toBeNull();
      expect(button?.getAttribute("aria-label")).toBe(label);
    }
  });

  test("copies the image and reports Copied", async () => {
    servePng();
    installClipboard();
    await openLightbox(remote());

    await press("Copy image");

    expect(FakeClipboardItem.instances).toHaveLength(1);
    expect(Object.keys(FakeClipboardItem.instances[0]?.data ?? {})).toEqual(["image/png"]);
    expect(statusText()).toBe("Copied");
  });

  test("reports why a copy failed", async () => {
    servePng();
    installClipboard(async () => {
      throw new Error("denied by the browser");
    });
    await openLightbox(remote());

    await press("Copy image");

    expect(statusText()).toBe("Couldn't copy: The image could not be copied.");
  });

  test("copies the remote link and reports Link copied", async () => {
    const texts = installClipboard();
    await openLightbox(remote());

    await press("Copy image link");

    expect(texts).toEqual(["https://example.com/shot.png"]);
    expect(statusText()).toBe("Link copied");
  });

  test("opens a remote image in the browser", async () => {
    const opened = installBridge();
    await openLightbox(remote());

    await press("Open image in browser");

    expect(opened).toEqual(["https://example.com/shot.png"]);
  });

  test("copies the local path and offers no browser action for a local image", async () => {
    const texts = installClipboard();
    await openLightbox({
      source: { kind: "local", path: "/abs/shot.png" },
      alt: "",
      name: "shot.png",
    });

    expect(document.querySelector('button[aria-label="Copy image path"]')).not.toBeNull();
    expect(document.querySelector('button[aria-label="Open image in browser"]')).toBeNull();
    expect(
      document.querySelector<HTMLButtonElement>('button[aria-label="Copy image"]')?.disabled,
    ).toBe(true);

    await press("Copy image path");

    expect(texts).toEqual(["/abs/shot.png"]);
    expect(statusText()).toBe("Path copied");
  });

  test("copies the resolved attachment URL and offers no browser action for attachments", async () => {
    const texts = installClipboard();
    await openLightbox({
      source: { kind: "attachment", id: "att-1" },
      alt: "",
      name: "shot.png",
    });

    await press("Copy image link");

    expect(texts).toHaveLength(1);
    expect(texts[0]?.endsWith("/api/attachments/att-1")).toBe(true);
    expect(statusText()).toBe("Link copied");
    expect(document.querySelector('button[aria-label="Open image in browser"]')).toBeNull();
  });
});
