import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act, createRef, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { PreviewableEmbed } from "../../../src/components/home/ComposerEmbedPreviewDialog.tsx";
import { createSnippetEmbed } from "../../../src/components/home/composerEmbeds.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type DialogModule = typeof import("../../../src/components/home/ComposerEmbedPreviewDialog.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;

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
let ComposerEmbedPreviewDialog: DialogModule["ComposerEmbedPreviewDialog"];
let root: Root | null = null;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ ComposerEmbedPreviewDialog } =
    await import("../../../src/components/home/ComposerEmbedPreviewDialog.tsx"));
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
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const IMAGE: PreviewableEmbed = {
  kind: "image",
  id: "shot",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 212_000,
  previewUrl: "blob:shot",
  attachment: { name: "shot.png", mimeType: "image/png" },
};
const NO_PREVIEW: PreviewableEmbed = {
  kind: "image",
  id: "gone",
  name: "gone.png",
  sizeBytes: 10,
  previewUrl: null,
  attachment: { name: "gone.png" },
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

const installClipboard = (write?: () => Promise<void>) => {
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: FakeClipboardItem,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { write: write ?? (async () => undefined), writeText: async () => undefined },
    configurable: true,
  });
};

const openPreview = async (embed: PreviewableEmbed) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <ComposerEmbedPreviewDialog
        embed={embed}
        returnFocusRef={createRef<HTMLElement>()}
        onClose={noop}
        onRemove={noop}
        onMoveToInput={noop}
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
};

describe("ComposerEmbedPreviewDialog image actions", () => {
  test("shows Copy image and Save image in the header for an image preview", async () => {
    await openPreview(IMAGE);

    expect(document.querySelector('button[aria-label="Copy image"]')).not.toBeNull();
    expect(document.querySelector('button[aria-label="Save image"]')).not.toBeNull();
    const header = document.querySelector('[role="dialog"] header');
    expect(header?.querySelector('button[aria-label="Copy image"]')).not.toBeNull();
    expect(header?.querySelector('button[aria-label="Save image"]')).not.toBeNull();
  });

  test("copies the preview image and reports Copied", async () => {
    servePng();
    installClipboard();
    await openPreview(IMAGE);

    await press("Copy image");

    expect(FakeClipboardItem.instances).toHaveLength(1);
    expect(Object.keys(FakeClipboardItem.instances[0]?.data ?? {})).toEqual(["image/png"]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Copied");
  });

  test("reports why a copy failed", async () => {
    servePng();
    installClipboard(async () => {
      throw new Error("denied by the browser");
    });
    await openPreview(IMAGE);

    await press("Copy image");

    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "Couldn't copy: The image could not be copied.",
    );
  });

  test("saves the preview image", async () => {
    servePng();
    const anchorClick = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(noop);
    await openPreview(IMAGE);

    await press("Save image");
    const downloads = anchorClick.mock.contexts.map(
      (anchor) => (anchor as HTMLAnchorElement).download,
    );
    anchorClick.mockRestore();

    expect(downloads).toEqual(["shot.png"]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Saved");
  });

  test("shows no image actions for a snippet preview", async () => {
    await openPreview(createSnippetEmbed("hello", 1));

    expect(document.querySelector('button[aria-label="Copy image"]')).toBeNull();
    expect(document.querySelector('button[aria-label="Save image"]')).toBeNull();
  });

  test("shows no image actions when there is no image source", async () => {
    await openPreview(NO_PREVIEW);

    expect(document.querySelector('button[aria-label="Copy image"]')).toBeNull();
    expect(document.querySelector('button[aria-label="Save image"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "No preview available.",
    );
  });
});
