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
    (option) => option.textContent === name,
  );
  if (match === undefined) throw new Error(`No "${name}" row in the model list.`);
  return match;
};

const shownEffort = () =>
  document
    .querySelector("[role='slider'][aria-label='Reasoning effort']")
    ?.getAttribute("aria-valuetext");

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

  test("the trigger names the effort the hover card showed for the current model", async () => {
    const trigger = await openPicker("max");

    await hover("Opus 5.5");
    expect(shownEffort()).toBe("Max");
    expect(trigger.textContent).toContain("Max");
  });
});
