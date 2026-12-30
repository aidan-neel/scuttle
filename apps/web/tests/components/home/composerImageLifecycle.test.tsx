import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";
import type { ThreadAttachment } from "@scuttle/contracts";
import { UNDO_COMMAND } from "lexical";
import { act } from "react";
import { PAGE_ORIGIN, setupComposerHarness } from "../../support/composerHarness.tsx";

const SHOT = {
  id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const harness = setupComposerHarness();
const { calls, deleted, uploads, settle, mountComposer, backspaceChip, openPreview, send } =
  harness;
const revoked: string[] = [];
let createdCount = 0;
let blobUrlSpies: ReadonlyArray<Mock<(...args: never[]) => unknown>> = [];

// happy-dom swaps the global URL class, so the spies restore the class they patched.
beforeAll(() => {
  blobUrlSpies = [
    spyOn(URL, "createObjectURL").mockImplementation(
      () => `blob:${PAGE_ORIGIN}/preview-${++createdCount}`,
    ),
    spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
      revoked.push(url);
    }),
  ];
});

beforeEach(() => {
  revoked.length = 0;
});

afterAll(() => {
  for (const spy of blobUrlSpies) spy.mockRestore();
});

const pngFile = (name: string) => new File([PNG_BYTES], name, { type: "image/png" });

const pasteImage = async (container: HTMLElement, name: string) => {
  await harness.pickFiles(container, [pngFile(name)]);
  const uploaded = uploads.find((upload) => upload.name === name);
  if (uploaded === undefined) throw new Error(`${name} was not uploaded.`);

  return { id: uploaded.id, blobUrl: chipImageSrc(container, name) };
};

const chipImage = (container: HTMLElement, name: string) =>
  harness.findChip(container, name).querySelector("img");

const chipImageSrc = (container: HTMLElement, name: string) => {
  const src = chipImage(container, name)?.getAttribute("src");
  if (src == null) throw new Error(`The ${name} chip shows no picture.`);

  return src;
};

const previewImage = () => document.querySelector<HTMLImageElement>('[role="dialog"] img');

const failToLoad = (image: Element | null) =>
  act(async () => {
    if (image === null) throw new Error("There is no picture to fail.");
    image.dispatchEvent(new Event("error"));
  });

const closePreview = async () => {
  const done = [...document.querySelectorAll('[role="dialog"] button')].find(
    (button) => button.textContent === "Done",
  );
  if (!(done instanceof HTMLButtonElement)) throw new Error("The preview has no Done button.");
  await act(async () => done.click());
  await settle();
};

const pageHide = () =>
  window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));

describe("pasted image chips", () => {
  test("undoing a chip's removal brings back its loaded picture in the chip and the preview", async () => {
    const { container, editor } = await mountComposer("thread:undo-paste");
    const { blobUrl } = await pasteImage(container, "paste.png");
    expect(blobUrl.startsWith("blob:")).toBe(true);

    await backspaceChip(editor, "paste.png");
    await settle();
    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined);
    });
    await settle();

    expect(revoked).toEqual([]);
    expect(chipImageSrc(container, "paste.png")).toBe(blobUrl);
    await openPreview(container, "paste.png");
    expect(previewImage()?.getAttribute("src")).toBe(blobUrl);
  });

  test("a chip removed for good releases its picture and deletes its upload when the draft is sent", async () => {
    const { container, editor, submitted } = await mountComposer("thread:final");
    const { id, blobUrl } = await pasteImage(container, "gone.png");
    const kept = await pasteImage(container, "kept.png");

    await backspaceChip(editor, "gone.png");
    await settle();
    expect(revoked).toEqual([]);
    expect(deleted).toEqual([]);

    await send(container);

    expect(submitted.flatMap(({ attachments }) => attachments.map(({ id }) => id))).toEqual([
      kept.id,
    ]);
    expect(revoked.toSorted()).toEqual([blobUrl, kept.blobUrl].toSorted());
    expect(deleted).toEqual([id]);
  });

  test("switching drafts releases a removed chip's picture and deletes its upload", async () => {
    const { container, editor, switchTo } = await mountComposer("thread:switch-a");
    const { id, blobUrl } = await pasteImage(container, "switch.png");
    await backspaceChip(editor, "switch.png");
    await settle();

    await switchTo("thread:switch-b");
    await settle();

    expect(revoked).toEqual([blobUrl]);
    expect(deleted).toEqual([id]);
  });

  test("a chip whose picture no longer loads shows the stored upload instead", async () => {
    const { container } = await mountComposer("thread:fallback");
    const { id } = await pasteImage(container, "stale.png");
    const stored = `/api/attachments/${id}`;

    await failToLoad(chipImage(container, "stale.png"));
    expect(chipImageSrc(container, "stale.png")).toBe(`${stored}?cover=24x24`);

    await openPreview(container, "stale.png");
    await failToLoad(previewImage());
    expect(previewImage()?.getAttribute("src")).toBe(stored);
    await closePreview();

    await failToLoad(chipImage(container, "stale.png"));
    expect(chipImage(container, "stale.png")).toBeNull();
  });
});

describe("leaving the page", () => {
  test("sends the delete for a just-removed chip before the page goes away", async () => {
    const { editor, composer } = await mountComposer("thread:quit");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
    await backspaceChip(editor, "shot.png");
    calls.length = 0;

    pageHide();

    expect(
      calls.map(({ url, init }) => ({ url, method: init?.method, keepalive: init?.keepalive })),
    ).toEqual([{ url: `/api/attachments/${SHOT.id}`, method: "DELETE", keepalive: true }]);
  });
});
