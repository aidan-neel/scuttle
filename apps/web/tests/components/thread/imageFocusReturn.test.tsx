import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ThreadAttachment } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { GalleryImage } from "../../../src/components/thread/markdownImages.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type AttachmentsModule = typeof import("../../../src/components/thread/ImageAttachments.tsx");
type GalleryModule = typeof import("../../../src/components/thread/MarkdownImageGallery.tsx");
type SeedModule = typeof import("../../support/staleDialogFocus.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const SHOT = { id: "att-1", kind: "image", name: "shot.png" } satisfies ThreadAttachment;
const DIAGRAM: GalleryImage = {
  source: { kind: "remote", url: "https://example.com/diagram.png" },
  alt: "Diagram",
  name: "diagram.png",
};

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: typeof import("motion/react");
let attachments: AttachmentsModule;
let gallery: GalleryModule;
let seed: SeedModule["seedStaleDialogFocus"];
let roots: Array<Root> = [];

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  attachments = await import("../../../src/components/thread/ImageAttachments.tsx");
  gallery = await import("../../../src/components/thread/MarkdownImageGallery.tsx");
  ({ seedStaleDialogFocus: seed } = await import("../../support/staleDialogFocus.tsx"));
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots = [];
  document.body.innerHTML = "";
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
  const root = client.createRoot(container);
  roots.push(root);
  await act(async () => root.render(node));
  await settle();
  return root;
};

const renderWithStaleFocus = async (node: ReactNode) => {
  await mount(
    <button type="button" aria-label="New Scuttlehead">
      +
    </button>,
  );
  const decoy = document.querySelector<HTMLElement>('[aria-label="New Scuttlehead"]');
  if (decoy === null) throw new Error("Expected the decoy button");
  await mount(node);
  const seeder = await mount(null);
  await seed(seeder, decoy);
  expect(document.activeElement).toBe(document.body);
};

const find = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`Expected ${selector} to be rendered`);
  return element;
};

const pressEscape = async () => {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
};

const previewAndClose = async (opener: HTMLElement) => {
  await act(async () => opener.click());
  await settle();
  expect(document.querySelector("[data-image-lightbox]")).not.toBeNull();
  await pressEscape();
  expect(document.querySelector("[data-image-lightbox]")).toBeNull();
};

describe("thread image focus return", () => {
  test("Esc returns focus to a clicked attachment thumbnail when the click left <body> focused", async () => {
    await renderWithStaleFocus(<attachments.ImageAttachmentList attachments={[SHOT]} />);
    const thumbnail = find('[aria-label="Preview shot.png"]');

    await previewAndClose(thumbnail);

    expect(document.activeElement).toBe(thumbnail);
  });

  test("Esc returns focus to an attachment thumbnail opened from the keyboard", async () => {
    await renderWithStaleFocus(<attachments.ImageAttachmentList attachments={[SHOT]} />);
    const thumbnail = find('[aria-label="Preview shot.png"]');
    thumbnail.focus();

    await previewAndClose(thumbnail);

    expect(document.activeElement).toBe(thumbnail);
  });

  test("Esc returns focus to a clicked inline Markdown image when the click left <body> focused", async () => {
    await renderWithStaleFocus(
      <gallery.ImageGalleryProvider markdown="![Diagram](https://example.com/diagram.png)">
        <gallery.MarkdownImages images={[DIAGRAM]} />
      </gallery.ImageGalleryProvider>,
    );
    const card = find('[aria-label="View diagram.png"]');

    await previewAndClose(card);

    expect(document.activeElement).toBe(card);
  });

  test("Esc moves focus to the thread's composer when the opening image card has unmounted", async () => {
    const thread = (showCard: boolean) => (
      <section data-thread-view="">
        <gallery.ImageGalleryProvider markdown="![Diagram](https://example.com/diagram.png)">
          {showCard && <gallery.MarkdownImages images={[DIAGRAM]} />}
        </gallery.ImageGalleryProvider>
        <textarea data-composer-input="" aria-label="Message" />
      </section>
    );
    await renderWithStaleFocus(null);
    const root = await mount(thread(true));
    const card = find('[aria-label="View diagram.png"]');
    await act(async () => card.click());
    await settle();

    await act(async () => root.render(thread(false)));
    await pressEscape();

    expect(card.isConnected).toBe(false);
    expect(document.querySelector("[data-image-lightbox]")).toBeNull();
    expect(document.activeElement).toBe(find('[aria-label="Message"]'));
  });

  test("thumbnails and inline images sit in the Tab order with a focus-visible ring", async () => {
    await mount(
      <>
        <attachments.ImageAttachmentList attachments={[SHOT]} />
        <gallery.ImageGalleryProvider markdown="">
          <gallery.MarkdownImages images={[DIAGRAM]} />
        </gallery.ImageGalleryProvider>
      </>,
    );

    for (const label of ["Preview shot.png", "View diagram.png"]) {
      const control = find(`[aria-label="${label}"]`);
      expect(control.getAttribute("tabindex")).toBe("0");
      expect(control.className.split(/\s+/)).toContain("focus-visible:shadow-focus");
    }
  });
});
