import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { THREAD_TITLE_MAX_LENGTH } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import * as motion from "motion/react";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type DialogModule = typeof import("../../../src/components/shell/RenameThreadDialog.tsx");

let client: ClientModule;
let dialogModule: DialogModule;
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  dialogModule = await import("../../../src/components/shell/RenameThreadDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
  resetRenderModeCache();
});

const THREAD_ID = ThreadId.make("thread-rename");

const mountDialog = async (
  initialTitle: string,
  onRename: (id: ThreadId, title: string) => void = () => undefined,
) => {
  const { RenameThreadDialog } = dialogModule;
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <RenameThreadDialog
        thread={open ? { id: THREAD_ID, title: initialTitle } : null}
        onOpenChange={setOpen}
        onRename={onRename}
      />
    );
  }
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
};

const titleInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Thread title"]');
  if (input === null) throw new Error("The rename field is not on screen.");
  return input;
};

describe("RenameThreadDialog", () => {
  test("opens with the title focused, selected, and capped at the shared limit", async () => {
    await mountDialog("Old title");
    const input = titleInput();

    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Old title".length);
    expect(input.maxLength).toBe(THREAD_TITLE_MAX_LENGTH);
  });

  test("submits the trimmed title and closes when saved", async () => {
    const onRename = mock<(id: ThreadId, title: string) => void>();
    await mountDialog("Old title", onRename);
    const save = [...document.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "Save",
    );
    if (save === undefined) throw new Error("Expected Save button");

    await act(async () => {
      const input = titleInput();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "  New title  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      save.click();
    });

    expect(onRename).toHaveBeenCalledWith(THREAD_ID, "New title");
    expect(document.querySelector('input[aria-label="Thread title"]')).toBeNull();
  });
});
