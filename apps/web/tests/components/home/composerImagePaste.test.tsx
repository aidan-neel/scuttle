import { expect, test } from "bun:test";
import { COMMAND_PRIORITY_NORMAL, PASTE_COMMAND } from "lexical";
import { act } from "react";
import { setupComposerHarness } from "../../support/composerHarness.tsx";

const { mountComposer, settle, uploads, deleted, findChip } = setupComposerHarness();

const screenshot = () => new File(["pixels"], "shot.png", { type: "image/png" });

const paste = async (clipboardData: DataTransfer) => {
  const { editor, container } = await mountComposer("thread:paste");
  const input = editor.getRootElement();
  if (!input) throw new Error("Missing composer input");
  const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  let reachedLowerPriority = false;
  const unregister = editor.registerCommand(
    PASTE_COMMAND,
    () => {
      reachedLowerPriority = true;
      return false;
    },
    COMMAND_PRIORITY_NORMAL,
  );
  await act(async () => {
    input.focus();
    input.dispatchEvent(event);
  });
  unregister();
  await settle();
  return { container, event, reachedLowerPriority };
};

test("a screenshot exposed only as an item beats the plain text paste handler", async () => {
  const data = new DataTransfer();
  data.setData("text/plain", "image caption");
  data.items.add(screenshot());
  Object.defineProperty(data, "files", { value: [] });

  const { container, event, reachedLowerPriority } = await paste(data);
  expect(reachedLowerPriority).toBe(false);
  expect(event.defaultPrevented).toBe(true);
  expect(uploads.map((file) => file.name)).toEqual(["shot.png"]);
  expect(findChip(container, "shot.png")).toBeDefined();
  expect(deleted).toEqual([]);
});

test("a file listed in both clipboard collections uploads once", async () => {
  const data = new DataTransfer();
  data.items.add(screenshot());
  const { event } = await paste(data);
  expect(event.defaultPrevented).toBe(true);
  expect(uploads).toHaveLength(1);
});

test("a files-only clipboard still attaches an image", async () => {
  const data = new DataTransfer();
  Object.defineProperty(data, "files", { value: [screenshot()] });
  await paste(data);
  expect(uploads.map((file) => file.name)).toEqual(["shot.png"]);
});

test("short text still reaches Lexical", async () => {
  const data = new DataTransfer();
  data.setData("text/plain", "hello");
  expect((await paste(data)).reachedLowerPriority).toBe(true);
  expect(uploads).toEqual([]);
});

test("Lexical insertFromPaste passes the input event's image to the composer", async () => {
  const { editor } = await mountComposer("thread:beforeinput");
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(screenshot());
  const event = new InputEvent("beforeinput", {
    inputType: "insertFromPaste",
    dataTransfer,
    cancelable: true,
  });
  await act(async () => {
    editor.dispatchCommand(PASTE_COMMAND, event);
  });
  await settle();
  expect(uploads).toHaveLength(1);
  expect(event.defaultPrevented).toBe(true);
});

test("uses the clipboard item's image MIME when the file has none", async () => {
  const data = new DataTransfer();
  data.items.add(new File(["pixels"], "image"));
  Object.defineProperty(data.items[0], "type", { value: "image/png" });
  Object.defineProperty(data, "files", { value: [] });
  await paste(data);
  expect(uploads.map((file) => file.mimeType)).toEqual(["image/png"]);
});

test("a typeless file in both collections uses the image item's MIME once", async () => {
  const data = new DataTransfer();
  data.setData("text/plain", "caption");
  const file = new File(["pixels"], "image");
  data.items.add(file);
  Object.defineProperty(data.items[1], "type", { value: "image/png" });
  Object.defineProperty(data, "files", { value: [file] });
  await paste(data);
  expect(uploads.map((upload) => upload.mimeType)).toEqual(["image/png"]);
});
