import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as motion from "motion/react";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { ComposerInputRow } from "../../../src/components/home/ComposerInputRow.tsx";
import {
  ComposerStopSlot,
  STOP_SLOT_HOLD_MS,
} from "../../../src/components/home/ComposerSendControls.tsx";
import { COMPOSER_ICON_CONTROL } from "../../../src/components/ui/composerControl.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

const noop = () => undefined;
const STOP = '[aria-label="Stop running turn"]';
const HOLD = "[data-stop-slot-hold]";

let client: ClientModule;
let root: Root | null = null;
let container: HTMLDivElement;
let stops = 0;
let dictations = 0;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  stops = 0;
  dictations = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const row = (running: boolean, hasDraft = false) => (
  <ComposerInputRow
    tray={{ kind: "beneath", bar: null }}
    plusMenu={{
      editorRef: { current: null },
      filesAvailable: true,
      onUpload: noop,
      onMention: noop,
      onSkills: noop,
    }}
    onPlanOff={null}
    uploadingCount={0}
    uploadError={null}
    onDismissUploadError={noop}
    running={running}
    canSend={hasDraft}
    hasDraft={hasDraft}
    onStop={() => {
      stops += 1;
    }}
    voice={
      <button
        type="button"
        aria-label="Dictate"
        onClick={() => {
          dictations += 1;
        }}
      />
    }
  />
);

const mount = async (node: ReactNode) => {
  if (root === null) {
    container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  await act(async () => root?.render(node));
};

const render = (running: boolean, hasDraft = false) => mount(row(running, hasDraft));

const renderSlot = (running: boolean) =>
  mount(
    <ComposerStopSlot
      onStop={
        running
          ? () => {
              stops += 1;
            }
          : undefined
      }
    />,
  );

const waitOutHold = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, STOP_SLOT_HOLD_MS + 50)));

const actionLabels = () =>
  [...container.querySelectorAll<HTMLElement>("[data-composer-actions] button")].map(
    (node) => node.getAttribute("aria-label") ?? "",
  );

const lastAction = () => {
  const node = [...container.querySelectorAll<HTMLElement>("[data-composer-actions] button")].at(
    -1,
  );
  if (node === undefined) throw new Error("Expected a composer action");
  return node;
};

describe("composer send slot", () => {
  test("an idle composer shows the mic and Send", async () => {
    await render(false);
    expect(actionLabels()).toEqual(["Dictate", "Send message"]);
  });

  test("a running turn with nothing typed turns Send into Stop", async () => {
    await render(true);
    expect(actionLabels()).toEqual(["Dictate", "Stop running turn"]);
    lastAction().click();
    expect(stops).toBe(1);
  });

  test("typing during a run turns Stop back into Send", async () => {
    await render(true, true);
    expect(actionLabels()).toEqual(["Dictate", "Send message"]);
    expect(lastAction().getAttribute("type")).toBe("submit");
  });

  test("a late second click where Stop was lands on a disabled Send", async () => {
    await render(true);
    lastAction().click();
    await render(false);
    expect(actionLabels()).toEqual(["Dictate", "Send message"]);
    expect(lastAction().getAttribute("aria-disabled")).toBe("true");
    expect(lastAction().hasAttribute("data-disabled")).toBe(true);
    lastAction().click();
    expect(stops).toBe(1);
    expect(dictations).toBe(0);
  });

  test("Send and Stop are one button that keeps its node and focus as the turn flips", async () => {
    await render(false, true);
    const slot = lastAction();
    slot.focus();
    for (const [running, hasDraft] of [
      [true, false],
      [false, false],
      [true, false],
      [true, true],
    ] as const) {
      await render(running, hasDraft);
      expect(lastAction()).toBe(slot);
      expect(document.activeElement).toBe(slot);
    }
  });

  test("both glyphs stay mounted and only the current one is shown", async () => {
    await render(true);
    const stopLayer = lastAction().querySelector("[data-stop-glyph]")?.parentElement;
    const sendLayer = lastAction().querySelector("[data-send-arrow]")?.parentElement;
    expect(stopLayer?.style.opacity).toBe("1");
    expect(sendLayer?.style.opacity).toBe("0");
    expect(stopLayer?.getAttribute("aria-hidden")).toBe("true");
    expect(sendLayer?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("standalone stop slot", () => {
  test("right after a turn stops, an inert slot the size of Stop holds its place", async () => {
    await renderSlot(true);
    expect(container.querySelector(STOP)).not.toBeNull();
    await renderSlot(false);
    expect(container.querySelector(STOP)).toBeNull();
    const hold = container.querySelector<HTMLElement>(HOLD);
    if (hold === null) throw new Error("Expected the held stop slot");
    expect(hold.tagName).toBe("SPAN");
    expect(hold.getAttribute("aria-hidden")).toBe("true");
    expect(hold.hasAttribute("tabindex")).toBe(false);
    expect(hold.classList).toContain("pointer-events-none");
    expect([...hold.classList]).toEqual(expect.arrayContaining(COMPOSER_ICON_CONTROL.split(" ")));
    expect(hold.classList).toContain("motion-reduce:invisible");
    expect(hold.classList).toContain("motion-safe:animate-stop-release");
  });

  test("after the hold the slot is gone", async () => {
    await renderSlot(true);
    await renderSlot(false);
    await waitOutHold();
    expect(container.querySelector(HOLD)).toBeNull();
  });

  test("a turn that restarts during the hold shows a live Stop and no stale slot", async () => {
    await renderSlot(true);
    await renderSlot(false);
    await renderSlot(true);
    expect(container.querySelector(HOLD)).toBeNull();
    expect(container.querySelector(STOP)).not.toBeNull();
  });
});
