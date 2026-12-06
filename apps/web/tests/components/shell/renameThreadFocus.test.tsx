import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { act, useLayoutEffect, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import type { RenameThreadTarget } from "../../../src/components/shell/RenameThreadDialog.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { useOpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import type * as Motion from "motion/react";

type ClientModule = typeof import("react-dom/client");
type DialogModule = typeof import("../../../src/components/shell/RenameThreadDialog.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const THREAD = { id: "t-1", title: "Plan" } as Thread;

let client: ClientModule;
let dialog: DialogModule;
let motion: typeof Motion;
let root: Root | null = null;

beforeAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  dialog = await import("../../../src/components/shell/RenameThreadDialog.tsx");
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

function Harness({
  opener,
  initial,
}: {
  readonly opener: string;
  readonly initial: RenameThreadTarget | null;
}) {
  const focus = useOpenerReturnFocus();
  const [target, setTarget] = useState<RenameThreadTarget | null>(initial);
  const openerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (initial !== null) focus.rememberOpener(openerRef.current);
  }, []);
  return (
    <>
      <button ref={openerRef} type="button" data-testid={opener}>
        Open
      </button>
      <dialog.RenameThreadDialog
        thread={target}
        onOpenChange={(next) => !next && setTarget(null)}
        onRename={() => undefined}
        returnFocus={focus.returnFocus}
      />
    </>
  );
}

const renderHarness = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Harness opener="opener" initial={THREAD} />);
  });
  await act(async () => Bun.sleep(50));
  return host;
};

describe("rename dialog focus", () => {
  test("saving the rename returns focus to the control that opened it", async () => {
    const host = await renderHarness();
    const opener = host.querySelector<HTMLButtonElement>('[data-testid="opener"]');
    const form = document.querySelector<HTMLFormElement>("form");
    if (opener === null || form === null) throw new Error("The rename dialog did not render.");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Bun.sleep(300);
    });
    expect(document.activeElement).toBe(opener);
  });
});
