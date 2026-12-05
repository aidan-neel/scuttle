import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type DialogShellModule = typeof import("../../../src/components/ui/DialogShell.tsx");
type PreviewModule = typeof import("../../../src/components/home/ComposerEmbedPreviewDialog.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let DialogShell: DialogShellModule["DialogShell"];
let ComposerEmbedPreviewDialog: PreviewModule["ComposerEmbedPreviewDialog"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ DialogShell } = await import("../../../src/components/ui/DialogShell.tsx"));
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const render = async (node: ReactNode) => {
  const page = document.createElement("p");
  page.textContent = "Transcript behind the dialog";
  const container = document.createElement("div");
  document.body.append(page, container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const pressSelectAll = (target: Element, chord: "meta" | "ctrl" = "meta") => {
  const event = new KeyboardEvent("keydown", {
    key: "a",
    metaKey: chord === "meta",
    ctrlKey: chord === "ctrl",
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);

  return event;
};

const byText = (label: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
  if (found === undefined) throw new Error(`Expected a "${label}" button to be rendered`);

  return found;
};

describe("Select all inside a modal dialog", () => {
  test("⌘A on a dialog button does not select the page behind the modal", async () => {
    await render(
      <DialogShell open onOpenChange={noop} className="w-96">
        <button type="button">Done</button>
      </DialogShell>,
    );

    expect(pressSelectAll(byText("Done")).defaultPrevented).toBe(true);
  });

  test("Ctrl+A on a dialog button does not select the page behind the modal", async () => {
    await render(
      <DialogShell open onOpenChange={noop} className="w-96">
        <button type="button">Done</button>
      </DialogShell>,
    );

    expect(pressSelectAll(byText("Done"), "ctrl").defaultPrevented).toBe(true);
  });

  test("⌘A in a text field inside a dialog keeps the native select-all", async () => {
    await render(
      <DialogShell open onOpenChange={noop} className="w-96">
        <input aria-label="Name" defaultValue="Sivi" />
      </DialogShell>,
    );
    const input = document.querySelector("input");
    if (input === null) throw new Error("Expected the dialog input to render");

    expect(pressSelectAll(input).defaultPrevented).toBe(false);
  });

  test("⌘A with Alt held is not treated as select all", async () => {
    await render(
      <DialogShell open onOpenChange={noop} className="w-96">
        <button type="button">Done</button>
      </DialogShell>,
    );
    const event = new KeyboardEvent("keydown", {
      key: "a",
      metaKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    byText("Done").dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  test("⌘A in a pasted-text preview selects only the snippet", async () => {
    await render(
      <ComposerEmbedPreviewDialog
        embed={{
          kind: "snippet",
          id: "snippet-1",
          label: "Pasted text",
          content: "first line\nsecond line",
          lineCount: 2,
        }}
        returnFocusRef={{ current: null }}
        onClose={noop}
        onRemove={noop}
        onMoveToInput={noop}
      />,
    );

    expect(pressSelectAll(byText("Move to input")).defaultPrevented).toBe(true);
    expect(window.getSelection()?.toString()).toBe("first line\nsecond line");
  });
});
