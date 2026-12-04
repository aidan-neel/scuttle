import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type ConfirmDialogModule = typeof import("../../../src/components/ui/ConfirmDialog.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let ConfirmDialog: ConfirmDialogModule["ConfirmDialog"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ ConfirmDialog } = await import("../../../src/components/ui/ConfirmDialog.tsx"));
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
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const button = (label: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
  if (found === undefined) throw new Error(`Expected a "${label}" button to be rendered`);

  return found;
};

describe("ConfirmDialog initial focus", () => {
  test("a destructive confirm opens with focus on Cancel, not the destructive action", async () => {
    await render(
      <ConfirmDialog
        open
        onOpenChange={noop}
        title="Delete issue?"
        description="This can't be undone."
        confirmLabel="Delete issue"
        onConfirm={noop}
      />,
    );

    expect(document.activeElement?.textContent).toBe("Cancel");
  });

  test("a destructive confirm still runs onConfirm when its action is clicked", async () => {
    const onConfirm = mock(noop);
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Remove project?"
        description="Its threads go too."
        confirmLabel="Remove project"
        tone="danger"
        onConfirm={onConfirm}
      />,
    );

    await act(async () => button("Remove project").click());
    await settle();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  test("a primary confirm opens with focus on its confirm action", async () => {
    await render(
      <ConfirmDialog
        open
        onOpenChange={noop}
        title="Restart now?"
        description="Scuttle reopens where you left off."
        confirmLabel="Restart"
        tone="primary"
        onConfirm={noop}
      />,
    );

    expect(document.activeElement?.textContent).toBe("Restart");
  });
});
