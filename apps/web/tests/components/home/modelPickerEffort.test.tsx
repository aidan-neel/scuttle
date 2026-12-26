import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { EffortLevel, ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type PickerModule = typeof import("../../../src/components/home/ModelPicker.tsx");

const model = (
  slug: string,
  name: string,
  efforts: ReadonlyArray<EffortLevel>,
  defaultEffort: EffortLevel,
): ProviderSnapshot["models"][number] => ({ slug, name, efforts: [...efforts], defaultEffort });

const CLAUDE: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    model("claude-opus-5-5", "Opus 5.5", ["low", "medium", "high", "max"], "high"),
    model("claude-sonnet-5-5", "Sonnet 5.5", ["low", "medium", "high"], "high"),
    model("claude-haiku-5-5", "Haiku 5.5", ["medium", "high"], "high"),
    { slug: "claude-instant", name: "Instant", efforts: [] },
  ],
  checkedAt: "2026-12-07T00:00:00.000Z",
};

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

let isoLayoutEffect: Record<string, unknown>;
let motion: typeof import("motion/react");
let client: typeof import("react-dom/client");
let pickers: PickerModule;
let root: Root | null = null;
let picked: ModelSelection[] = [];

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  client = await import("react-dom/client");
  pickers = await import("../../../src/components/home/ModelPicker.tsx");
  // The picker loads its popup lazily, and a cold load outlasts the wait after opening it.
  await import("../../../src/components/home/ModelPickerPopup.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  picked = [];
  localStorage.clear();
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Harness({ initial }: { readonly initial: ModelSelection }) {
  const [selection, setSelection] = useState(initial);
  return (
    <pickers.ModelPicker
      providers={[CLAUDE]}
      selection={selection}
      onChange={(next) => {
        picked.push(next);
        setSelection(next);
      }}
    />
  );
}

const openPicker = async (effort: EffortLevel) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  const initial: ModelSelection = {
    providerId: CLAUDE.id,
    providerKind: CLAUDE.kind,
    model: "claude-opus-5-5",
    effort,
  };
  await act(async () => root?.render(<Harness initial={initial} />));
  const trigger = container.querySelector("button");
  if (trigger === null) throw new Error("The model picker trigger did not render.");
  await act(async () => trigger.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return trigger;
};

const row = (name: string) => {
  const match = [...document.querySelectorAll<HTMLElement>("[role='option']")].find(
    (option) => option.querySelector("[data-model-name]")?.textContent === name,
  );
  if (match === undefined) throw new Error(`No "${name}" row in the model list.`);
  return match;
};

const slider = () =>
  document.querySelector<HTMLElement>("[role='slider'][aria-label='Reasoning effort']");

const shownEffort = () => slider()?.getAttribute("aria-valuetext");

const searchInput = () => {
  const input = document.querySelector<HTMLInputElement>("input[role='combobox']");
  if (input === null) throw new Error("The model picker is not open.");
  return input;
};

const press = async (target: HTMLElement | null, key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => target?.dispatchEvent(event));
  return event;
};

const type = async (text: string) => {
  const input = searchInput();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const hover = (name: string) =>
  act(async () => row(name).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })));

describe("ModelPicker reasoning effort on hover and click", () => {
  test("hovering a model shows the effort that clicking it applies when the model offers the current effort", async () => {
    await openPicker("low");

    await hover("Sonnet 5.5");
    expect(shownEffort()).toBe("Low");

    await act(async () => row("Sonnet 5.5").click());
    expect(picked.at(-1)).toMatchObject({ model: "claude-sonnet-5-5", effort: "low" });
  });

  test("hovering a model without the current effort shows its default, which clicking applies", async () => {
    await openPicker("low");

    await hover("Haiku 5.5");
    expect(shownEffort()).toBe("High");

    await act(async () => row("Haiku 5.5").click());
    expect(picked.at(-1)).toMatchObject({ model: "claude-haiku-5-5", effort: "high" });
  });

  test("the trigger names the effort the bar shows for the current model", async () => {
    const trigger = await openPicker("max");

    await hover("Opus 5.5");
    expect(shownEffort()).toBe("Max");
    expect(trigger.textContent).toContain("Max");
  });
});

describe("ModelPicker effort bar", () => {
  test("Right and Left in an empty search step the effort live and keep the picker open", async () => {
    const trigger = await openPicker("medium");

    const right = await press(searchInput(), "ArrowRight");
    expect(right.defaultPrevented).toBe(true);
    expect(shownEffort()).toBe("High");
    expect(trigger.textContent).toContain("High");

    await press(searchInput(), "ArrowLeft");
    await press(searchInput(), "ArrowLeft");
    expect(shownEffort()).toBe("Low");
    expect(picked.map((next) => next.effort)).toEqual(["high", "medium", "low"]);
    expect(document.activeElement).toBe(searchInput());
  });

  test("Left at the lowest effort and Right at the highest change nothing", async () => {
    await openPicker("low");
    await press(searchInput(), "ArrowLeft");
    expect(picked).toEqual([]);

    await press(slider(), "End");
    await press(searchInput(), "ArrowRight");
    expect(picked.map((next) => next.effort)).toEqual(["max"]);
  });

  test("Left and Right move the caret, not the effort, once the search has text", async () => {
    await openPicker("medium");
    await type("opus");

    const left = await press(searchInput(), "ArrowLeft");
    const right = await press(searchInput(), "ArrowRight");

    expect(left.defaultPrevented).toBe(false);
    expect(right.defaultPrevented).toBe(false);
    expect(picked).toEqual([]);
  });

  test("Left and Right with a modifier leave the effort alone", async () => {
    await openPicker("medium");

    const event = await press(searchInput(), "ArrowRight", { shiftKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(picked).toEqual([]);
  });

  test("arrow keys, Home and End on the slider change the effort without closing", async () => {
    await openPicker("medium");

    await press(slider(), "ArrowRight");
    await press(slider(), "Home");
    await press(slider(), "End");
    await press(slider(), "ArrowLeft");

    expect(picked.map((next) => next.effort)).toEqual(["high", "low", "max", "high"]);
    expect(slider()?.getAttribute("aria-valuenow")).toBe("2");
    expect(searchInput()).not.toBeNull();
  });

  test("stepping the effort of a highlighted model selects it at that effort", async () => {
    await openPicker("medium");

    await press(searchInput(), "ArrowDown");
    await press(searchInput(), "ArrowRight");

    expect(picked).toEqual([
      expect.objectContaining({ model: "claude-sonnet-5-5", effort: "high" }),
    ]);
  });

  test("a highlighted model without efforts hides the bar and ignores Left and Right", async () => {
    await openPicker("medium");

    await hover("Instant");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await press(searchInput(), "ArrowRight");
    expect(slider()).toBeNull();
    expect(picked).toEqual([]);

    await hover("Opus 5.5");
    expect(shownEffort()).toBe("Medium");
  });

  test("leaving the list hands the bar back to the current model", async () => {
    await openPicker("low");
    await hover("Haiku 5.5");
    expect(shownEffort()).toBe("High");

    await act(async () =>
      row("Haiku 5.5").dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: slider() }),
      ),
    );

    expect(shownEffort()).toBe("Low");
  });
});
