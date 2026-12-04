import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ComposerActionRow } from "../../../src/components/home/ComposerBottomBar.tsx";
import {
  COMPOSER_ACTION_SIZE,
  STOP_SLOT_HOLD_MS,
} from "../../../src/components/home/ComposerSendControls.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");

const noop = () => undefined;
const STOP = '[aria-label="Stop running turn"]';
const HOLD = "[data-stop-slot-hold]";
const DICTATE = '[aria-label="Dictate"]';

let client: ClientModule;
let root: Root | null = null;
let container: HTMLDivElement;
let stops = 0;
let dictations = 0;

beforeAll(async () => {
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
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const row = (running: boolean) => (
  <ComposerActionRow
    compact={false}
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
    canSend={false}
    hasDraft={false}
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

const render = async (running: boolean) => {
  if (root === null) {
    container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
  }
  await act(async () => root?.render(row(running)));
};

const waitOutHold = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, STOP_SLOT_HOLD_MS + 50)));

const actionNodes = () => [
  ...container.querySelectorAll<HTMLElement>(
    `[data-composer-actions] button, [data-composer-actions] ${HOLD}`,
  ),
];

const actionLabels = () => actionNodes().map((node) => node.getAttribute("aria-label") ?? "hold");

const leftOfSend = () => {
  const nodes = actionNodes();
  const send = nodes.findIndex((node) => node.getAttribute("aria-label") === "Send message");
  const node = nodes[send - 1];
  if (node === undefined) throw new Error("Expected a control left of Send");
  return node;
};

describe("composer stop slot", () => {
  test("an idle composer that never ran reserves no stop slot", async () => {
    await render(false);
    expect(container.querySelector(HOLD)).toBeNull();
    expect(actionLabels()).toEqual(["Dictate", "Send message"]);
  });

  test("right after a turn stops, the slot stays between the mic and Send", async () => {
    await render(true);
    expect(actionLabels()).toEqual(["Dictate", "Stop running turn", "Send message"]);

    await render(false);
    expect(container.querySelector(STOP)).toBeNull();
    expect(actionLabels()).toEqual(["Dictate", "hold", "Send message"]);
  });

  test("the held slot is inert, out of the tab order, and the size of Stop", async () => {
    await render(true);
    await render(false);
    const hold = container.querySelector<HTMLElement>(HOLD);
    if (hold === null) throw new Error("Expected the held stop slot");
    expect(hold.tagName).toBe("SPAN");
    expect(hold.getAttribute("aria-hidden")).toBe("true");
    expect(hold.hasAttribute("tabindex")).toBe(false);
    expect(hold.classList).toContain("pointer-events-none");
    expect(hold.classList).toContain(COMPOSER_ACTION_SIZE);
    expect(hold.classList).toContain("motion-reduce:invisible");
    expect(hold.classList).toContain("motion-safe:animate-stop-release");
  });

  test("a late second click where Stop was starts neither dictation nor another stop", async () => {
    await render(true);
    leftOfSend().click();
    expect(stops).toBe(1);

    await render(false);
    leftOfSend().click();
    expect(stops).toBe(1);
    expect(dictations).toBe(0);
  });

  test("after the hold the row collapses back to the idle mic and Send", async () => {
    await render(true);
    await render(false);
    await waitOutHold();
    expect(container.querySelector(HOLD)).toBeNull();
    expect(actionLabels()).toEqual(["Dictate", "Send message"]);
  });

  test("a turn that restarts during the hold shows a live Stop and no stale slot", async () => {
    await render(true);
    await render(false);
    await render(true);
    expect(container.querySelector(HOLD)).toBeNull();
    expect(actionLabels()).toEqual(["Dictate", "Stop running turn", "Send message"]);

    await waitOutHold();
    expect(actionLabels()).toEqual(["Dictate", "Stop running turn", "Send message"]);
  });
});
