import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { DesktopBridge, DesktopSaveFileInput } from "@scuttle/contracts";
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

const realFetch = globalThis.fetch;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(window, "scuttleDesktop");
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

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

const serveImage = (status = 200) => {
  const requested: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(PNG, { status, headers: { "content-type": "image/png" } });
    },
    { preconnect: realFetch.preconnect },
  );

  return requested;
};

const installBridge = (saveFile: DesktopBridge["saveFile"]) => {
  const opened: string[] = [];
  const bridge: DesktopBridge = {
    getDesktopInfo: async () => ({ platform: "darwin", appVersion: "0.0.0", serverUrl: "" }),
    openExternal: async (url) => {
      opened.push(url);
    },
    ...(saveFile === undefined ? {} : { saveFile }),
  };
  Object.defineProperty(window, "scuttleDesktop", { value: bridge, configurable: true });

  return opened;
};

const openLightbox = async (onClose: () => void = noop) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <ImageGalleryLightbox
        images={[remote("shot.png")]}
        index={0}
        onIndexChange={noop}
        onClose={onClose}
        returnFocus={NO_OPENER}
      />,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

  const download = document.querySelector<HTMLButtonElement>('button[aria-label="Download image"]');
  if (download === null) throw new Error("Expected the Download image button");

  return download;
};

const press = async (button: HTMLButtonElement) => {
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
};

describe("ImageGalleryLightbox download", () => {
  test("saves through the desktop bridge and confirms where the file went", async () => {
    const requested = serveImage();
    const saved: DesktopSaveFileInput[] = [];
    installBridge(async (input) => {
      saved.push(input);
      return { path: "/Users/me/Downloads/shot.png", fileName: "shot.png" };
    });
    const anchorClick = spyOn(HTMLAnchorElement.prototype, "click");

    await press(await openLightbox());
    anchorClick.mockRestore();

    expect(requested).toEqual(["https://example.com/shot.png"]);
    expect(saved).toEqual([{ fileName: "shot.png", base64: "iVBORw==" }]);
    expect(anchorClick).not.toHaveBeenCalled();
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Saved to Downloads");
    expect(status?.getAttribute("title")).toBe("/Users/me/Downloads/shot.png");
  });

  test("stays open and closes on Escape after a desktop save", async () => {
    serveImage();
    installBridge(async () => ({ path: "/Users/me/Downloads/shot.png", fileName: "shot.png" }));
    let closed = 0;
    const download = await openLightbox(() => {
      closed += 1;
    });

    await press(download);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      download.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(closed).toBe(1);
  });

  test("uses a download link in a browser", async () => {
    serveImage();
    const anchorClick = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(noop);

    await press(await openLightbox());
    const downloads = anchorClick.mock.contexts.map(
      (anchor) => (anchor as HTMLAnchorElement).download,
    );
    anchorClick.mockRestore();

    expect(downloads).toEqual(["shot.png"]);
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  test("shows why a desktop save failed instead of leaving the app", async () => {
    serveImage();
    const opened = installBridge(async () => {
      throw new Error("Disk full.");
    });

    await press(await openLightbox());

    expect(opened).toEqual([]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "Couldn't save: Disk full.",
    );
  });

  test("opens the image externally when it cannot be fetched", async () => {
    serveImage(404);
    const saved: DesktopSaveFileInput[] = [];
    const opened = installBridge(async (input) => {
      saved.push(input);
      return { path: "", fileName: "" };
    });

    await press(await openLightbox());

    expect(saved).toEqual([]);
    expect(opened).toEqual(["https://example.com/shot.png"]);
  });

  test("ignores a second press while a save is in flight", async () => {
    serveImage();
    let finish: () => void = noop;
    const saved: DesktopSaveFileInput[] = [];
    installBridge(
      (input) =>
        new Promise((resolve) => {
          saved.push(input);
          finish = () => resolve({ path: "/Users/me/Downloads/shot.png", fileName: "shot.png" });
        }),
    );
    const download = await openLightbox();

    await press(download);
    await press(download);
    await act(async () => finish());

    expect(saved).toHaveLength(1);
  });
});
