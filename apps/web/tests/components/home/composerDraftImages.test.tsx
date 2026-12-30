import { describe, expect, test } from "bun:test";
import type { PromptChipSpan, ThreadAttachment } from "@scuttle/contracts";
import { KEY_DOWN_COMMAND, UNDO_COMMAND } from "lexical";
import { act } from "react";
import { DRAFTS_KEY, setupComposerHarness } from "../../support/composerHarness.tsx";

const SHOT = {
  id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;
const LOGO = {
  id: "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
  kind: "image",
  name: "logo.png",
  mimeType: "image/png",
  sizeBytes: 512,
} as const satisfies ThreadAttachment;

const imageChipAt = (at: number): ReadonlyArray<PromptChipSpan> => [
  { start: at, end: at, chip: { kind: "image", attachment: 0 } },
];

const {
  deleted,
  mountComposer,
  unmount,
  readSegments,
  typeAtEnd,
  backspaceChip,
  removeChipFromPreview,
  send,
  savedDrafts,
  settle,
} = setupComposerHarness();

describe("composer draft images", () => {
  test("image chips are numbered in the order they sit in the draft", async () => {
    const { container, composer } = await mountComposer("thread:numbered");
    await act(async () => composer.setDraft("Compare", [SHOT, LOGO]));

    const labels = [...container.querySelectorAll("[data-embed-kind='image'] [data-label]")].map(
      (label) => label.getAttribute("data-label"),
    );
    expect(labels).toEqual(["Image #1", "Image #2"]);
  });

  test("a draft keeps its image chip in place across a full remount", async () => {
    const first = await mountComposer("thread:relaunch");
    await act(async () => first.composer.setDraft("Fix this layout", [SHOT]));
    await typeAtEnd(first.editor, "please");
    await unmount();

    expect(savedDrafts()).toEqual([
      {
        key: "thread:relaunch",
        text: "Fix this layout please",
        images: [
          { id: SHOT.id, name: SHOT.name, mimeType: SHOT.mimeType, sizeBytes: 2048, at: 15 },
        ],
      },
    ]);

    const second = await mountComposer("thread:relaunch");
    expect(readSegments(second.editor)).toEqual(["Fix this layout", "[shot.png]", " please"]);
    expect(
      second.container.querySelector(`img[src$="/api/attachments/${SHOT.id}?cover=24x24"]`),
    ).not.toBeNull();

    await send(second.container);
    expect(second.submitted).toEqual([
      { prompt: "Fix this layout please", attachments: [SHOT], promptChips: imageChipAt(15) },
    ]);
    expect(deleted).toEqual([]);
  });

  test("a restored draft saves back unchanged", async () => {
    const first = await mountComposer("thread:stable");
    await act(async () => first.composer.setDraft("Before", [SHOT, LOGO]));
    await typeAtEnd(first.editor, "after");
    await unmount();
    const saved = savedDrafts();

    await mountComposer("thread:stable");
    await unmount();

    expect(savedDrafts()).toEqual(saved);
  });

  test("an older draft saved as text alone still loads", async () => {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify([{ key: "thread:old", text: "left over" }]));

    const { editor } = await mountComposer("thread:old");

    expect(readSegments(editor)).toEqual(["left over"]);
  });

  test("a draft whose image is gone shows a placeholder and still sends", async () => {
    const draft = {
      key: "thread:gone",
      text: "Old ",
      images: [{ ...SHOT, kind: undefined, at: 4 }],
    };
    localStorage.setItem(DRAFTS_KEY, JSON.stringify([draft]));
    const { container, submitted } = await mountComposer("thread:gone");
    const image = container.querySelector(`img[src$="/api/attachments/${SHOT.id}?cover=24x24"]`);
    if (image === null) throw new Error("The restored chip has no image.");

    await act(async () => image.dispatchEvent(new Event("error")));
    await send(container);

    expect(container.querySelector("[data-embed-kind='image'] img")).toBeNull();
    expect(submitted).toEqual([
      { prompt: "Old", attachments: [SHOT], promptChips: imageChipAt(3) },
    ]);
  });

  test("an image-only draft is kept", async () => {
    const first = await mountComposer("thread:image-only");
    await act(async () => first.composer.setDraft("", [SHOT]));
    await unmount();

    const second = await mountComposer("thread:image-only");

    expect(readSegments(second.editor)).toEqual(["[shot.png]", " "]);
  });

  test("Backspace on a chip deletes its upload once the draft is sent", async () => {
    const { container, editor, composer, submitted } = await mountComposer("thread:backspace");
    await act(async () => composer.setDraft("Compare", [SHOT, LOGO]));
    await backspaceChip(editor, "shot.png");
    await settle();

    await send(container);

    expect(submitted).toEqual([
      { prompt: "Compare", attachments: [LOGO], promptChips: imageChipAt(7) },
    ]);
    expect(deleted).toEqual([SHOT.id]);
  });

  test("removing a chip from its preview deletes the upload when the composer closes", async () => {
    const { container, composer } = await mountComposer("thread:preview");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await removeChipFromPreview(container, "shot.png");
    expect(container.querySelector("[data-embed-kind='image']")).toBeNull();

    await unmount();

    expect(deleted).toEqual([SHOT.id]);
  });

  test("an undone chip removal keeps the upload", async () => {
    const { editor, composer } = await mountComposer("thread:undo");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await backspaceChip(editor, "shot.png");
    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined);
    });
    expect(readSegments(editor)).toContain("[shot.png]");

    await unmount();

    expect(deleted).toEqual([]);
  });

  test("sending a message never deletes the images it sent", async () => {
    const { container, composer, submitted } = await mountComposer("thread:send");
    await act(async () => composer.setDraft("Ship it", [SHOT]));

    await send(container);
    await unmount();

    expect(submitted).toEqual([
      { prompt: "Ship it", attachments: [SHOT], promptChips: imageChipAt(7) },
    ]);
    expect(deleted).toEqual([]);
  });

  test("sending a prompt recalled with ArrowUp keeps the draft's hidden image", async () => {
    const { container, editor, composer, submitted } = await mountComposer("thread:recall");
    await typeAtEnd(editor, "earlier prompt");
    await send(container);
    await act(async () => composer.setDraft("Draft", [SHOT]));
    await act(async () => {
      const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
      editor.dispatchCommand(KEY_DOWN_COMMAND, event);
    });
    expect(readSegments(editor)).toEqual(["earlier prompt"]);

    await send(container);
    await unmount();

    expect(submitted.map(({ prompt }) => prompt)).toEqual(["earlier prompt", "earlier prompt"]);
    expect(deleted).toEqual([]);
  });

  test("switching drafts or closing the composer keeps saved images", async () => {
    const { editor, composer, switchTo } = await mountComposer("thread:a");
    await act(async () => composer.setDraft("Thread A", [SHOT]));

    await switchTo("thread:b");
    expect(readSegments(editor)).toEqual([]);
    await switchTo("thread:a");
    expect(readSegments(editor)).toEqual(["Thread A", "[shot.png]", " "]);
    await unmount();

    expect(deleted).toEqual([]);
  });
});
