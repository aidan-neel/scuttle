import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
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

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let ComposerEmbedPreviewDialog: DialogModule["ComposerEmbedPreviewDialog"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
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
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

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

  const dialog = document.querySelector('[role="dialog"]');
  if (dialog === null) throw new Error("Expected the preview dialog to be open");
  const [header, body, footer] = [...dialog.children];
  if (!header || !body || !footer) throw new Error("Expected header, body and footer");

  return { dialog, header, body, footer };
};

const classesOf = (element: Element | null | undefined) => {
  if (!element) throw new Error("Expected an element");
  return element.getAttribute("class")?.split(/\s+/) ?? [];
};

const IMAGE: PreviewableEmbed = {
  kind: "image",
  id: "shot",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 212_000,
  previewUrl: "blob:shot",
  attachment: { name: "shot.png", mimeType: "image/png" },
};

describe("ComposerEmbedPreviewDialog layout", () => {
  test("sizes the image body from its content so WebKit cannot collapse it to zero", async () => {
    const { header, body, footer } = await openPreview(IMAGE);

    expect(header.tagName).toBe("HEADER");
    expect(footer.tagName).toBe("FOOTER");
    expect(classesOf(header)).toContain("shrink-0");
    expect(classesOf(footer)).toContain("shrink-0");
    expect(classesOf(body)).toEqual(
      expect.arrayContaining(["flex-auto", "min-h-0", "overflow-hidden"]),
    );
    expect(classesOf(body)).not.toContain("flex-1");
  });

  test("caps the image to the room left between the header and footer", async () => {
    const { body } = await openPreview(IMAGE);
    const image = body.querySelector("img");

    expect(image?.getAttribute("alt")).toBe("shot.png");
    expect(classesOf(image)).toContain("max-h-[min(68dvh,45rem,calc(100dvh-10rem))]");
    expect(classesOf(image)).toContain("max-w-full");
  });

  test("sizes the snippet body from its content and keeps it scrollable", async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join("\n");
    const { body } = await openPreview(createSnippetEmbed(lines, 1));

    expect(body.tagName).toBe("PRE");
    expect(classesOf(body)).toEqual(
      expect.arrayContaining(["flex-auto", "min-h-0", "overflow-auto"]),
    );
    expect(classesOf(body)).not.toContain("flex-1");
  });
});
