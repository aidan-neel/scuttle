import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type DomModule = typeof import("react-dom");
type MotionModule = typeof import("motion/react");
type DialogShellModule = typeof import("../../../src/components/ui/DialogShell.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let dom: DomModule;
let motion: MotionModule;
let DialogShell: DialogShellModule["DialogShell"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  dom = await import("react-dom");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ DialogShell } = await import("../../../src/components/ui/DialogShell.tsx"));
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

const shell = (open: boolean) => (
  <DialogShell open={open} onOpenChange={noop} className="w-96">
    <button type="button">Inside</button>
  </DialogShell>
);

const layers = () => {
  const backdrop = document.querySelector<HTMLElement>(".scrim-backdrop");
  const popup = document.querySelector<HTMLElement>('[role="dialog"]');
  if (backdrop === null || popup === null) throw new Error("Expected the dialog layers to render");

  return { backdrop, popup };
};

describe("DialogShell exit", () => {
  test("an open dialog's scrim and popup take pointer events", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(shell(true)));
    await settle();

    const { backdrop, popup } = layers();
    expect(backdrop.style.pointerEvents).toBe("");
    expect(popup.style.pointerEvents).toBe("");
  });

  test("a closing dialog's scrim and popup let clicks through while they fade out", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(shell(true)));
    await settle();
    const exiting = { backdrop: "", popup: "" };
    await act(async () => {
      dom.flushSync(() => root?.render(shell(false)));
      const { backdrop, popup } = layers();
      exiting.backdrop = backdrop.style.pointerEvents;
      exiting.popup = popup.style.pointerEvents;
    });

    expect(exiting).toEqual({ backdrop: "none", popup: "none" });
  });
});
