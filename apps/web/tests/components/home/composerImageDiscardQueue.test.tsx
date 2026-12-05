import { describe, expect, test } from "bun:test";
import { createScuttleApiClient } from "@scuttle/client-runtime";
import type { ThreadAttachment } from "@scuttle/contracts";
import { UNDO_COMMAND } from "lexical";
import { act } from "react";
import {
  drainImageDiscards,
  PENDING_IMAGE_DISCARDS_KEY,
} from "../../../src/components/home/composerImageDiscards.ts";
import { setupComposerHarness } from "../../support/composerHarness.tsx";

const SHOT = {
  id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const harness = setupComposerHarness();
const { deleted, uploads, settle, mountComposer, unmount, backspaceChip, stopServer } = harness;

const pendingDiscards = (): unknown =>
  JSON.parse(localStorage.getItem(PENDING_IMAGE_DISCARDS_KEY) ?? "[]");

const relaunchDrain = async () => {
  drainImageDiscards(createScuttleApiClient().deleteAttachment);
  await settle();
};

const mountWithShot = async (draftKey: string) => {
  const mounted = await mountComposer(draftKey);
  await act(async () => mounted.composer.setDraft("Look", [SHOT]));

  return mounted;
};

describe("the pending image discard queue", () => {
  test("removing a chip queues its upload, and undo takes it back off the queue", async () => {
    const { container, editor } = await mountComposer("thread:undo-queue");
    await harness.pickFiles(container, [new File([PNG_BYTES], "paste.png", { type: "image/png" })]);
    const id = uploads.find((upload) => upload.name === "paste.png")?.id;

    await backspaceChip(editor, "paste.png");
    expect(pendingDiscards()).toEqual([id]);

    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined);
    });
    expect(pendingDiscards()).toEqual([]);

    await unmount();
    await relaunchDrain();
    expect(deleted).toEqual([]);
  });

  test("a chip removed just before the server stops is deleted on the next launch", async () => {
    const { editor } = await mountWithShot("thread:quit-queue");
    await backspaceChip(editor, "shot.png");
    stopServer(true);

    await unmount();
    expect(pendingDiscards()).toEqual([SHOT.id]);

    stopServer(false);
    await relaunchDrain();
    expect(deleted).toEqual([SHOT.id]);
    expect(pendingDiscards()).toEqual([]);
  });

  test("removing a chip from its preview queues its upload", async () => {
    const { container } = await mountWithShot("thread:preview-queue");

    await harness.removeChipFromPreview(container, "shot.png");

    expect(pendingDiscards()).toEqual([SHOT.id]);
  });

  test("the launch drain never deletes an image a saved draft still holds", async () => {
    await mountWithShot("thread:kept-queue");
    await unmount();
    localStorage.setItem(PENDING_IMAGE_DISCARDS_KEY, JSON.stringify([SHOT.id]));

    await relaunchDrain();

    expect(deleted).toEqual([]);
    expect(pendingDiscards()).toEqual([]);
  });

  test("a drain leaves alone a removal the open composer can still undo", async () => {
    const { editor } = await mountWithShot("thread:held-queue");
    await backspaceChip(editor, "shot.png");

    await relaunchDrain();

    expect(deleted).toEqual([]);
    expect(pendingDiscards()).toEqual([SHOT.id]);
  });
});
