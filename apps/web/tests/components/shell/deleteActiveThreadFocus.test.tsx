import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import type * as Motion from "motion/react";
import { ConfirmDialog } from "../../../src/components/ui/ConfirmDialog.tsx";
import { leavingReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

let client: ClientModule;
let motion: typeof Motion;
let root: Root | null = null;

beforeAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

// The dialog opens from the row, and confirming removes that row and leaves for Home.
function Harness({
  leaves,
  initialOpen,
}: {
  readonly leaves: boolean;
  readonly initialOpen: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [row, setRow] = useState(true);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const leavingRef = useRef(false);

  return (
    <>
      <button type="button" data-testid="composer">
        Composer
      </button>
      {row && (
        <button type="button" data-testid="row" onClick={() => setOpen(true)}>
          Thread row
        </button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete thread?"
        description="Gone for good."
        confirmLabel="Delete thread"
        returnFocus={leavingReturnFocus(popupRef, leavingRef)}
        onConfirm={async () => {
          leavingRef.current = leaves;
          if (!leaves) return;
          setRow(false);
          document.querySelector<HTMLElement>('[data-testid="composer"]')?.focus();
        }}
      />
    </>
  );
}

const confirmFromRow = async (leaves: boolean) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Harness leaves={leaves} initialOpen={false} />);
  });
  const row = document.querySelector<HTMLButtonElement>('[data-testid="row"]');
  if (row === null) throw new Error("The thread row did not render.");
  await act(async () => {
    row.focus();
    row.click();
    await Bun.sleep(50);
  });
  const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === "Delete thread",
  );
  if (confirm === undefined) throw new Error("The delete confirmation did not render.");
  await act(async () => {
    confirm.click();
    await Bun.sleep(300);
  });
};

describe("deleting the open thread", () => {
  test("focus lands on the Home composer after a confirmed delete that leaves the page", async () => {
    await confirmFromRow(true);
    expect(document.activeElement).toBe(document.querySelector('[data-testid="composer"]'));
  });
});
