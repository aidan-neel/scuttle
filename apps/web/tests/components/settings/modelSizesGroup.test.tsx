import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  EMPTY_SCOPED_MODEL_TIERS,
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierSize,
  type ProviderSnapshot,
  resolveEffectiveModelTiers,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
type ClientModule = typeof import("react-dom/client");
type SizesModule = typeof import("../../../src/components/settings/ModelSizesGroup.tsx");

const PROVIDER: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    {
      slug: "claude-opus-5-5",
      name: "Opus 5.5",
      isDefault: true,
      efforts: ["low", "medium", "high"],
      defaultEffort: "high",
    },
    { slug: "claude-haiku-5-5", name: "Haiku 5.5", efforts: ["low", "high"], defaultEffort: "low" },
  ],
  checkedAt: "2026-12-03T00:00:00.000Z",
};

const OPUS: ModelSelection = {
  providerId: PROVIDER.id,
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

let client: ClientModule;
let sizes: SizesModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  sizes = await import("../../../src/components/settings/ModelSizesGroup.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async () => {
  const sizeChanges: Array<[ModelTierSize, ModelSelection | undefined]> = [];
  const { ModelSizesGroup, withAllModelSizes } = sizes;
  function Harness() {
    const [layer, setLayer] = useState<ModelTierConfig>({});
    return (
      <ModelSizesGroup
        providers={[PROVIDER]}
        layer={layer}
        resolved={resolveEffectiveModelTiers({
          ...EMPTY_SCOPED_MODEL_TIERS,
          enabled: true,
          global: layer,
        })}
        scopeKind="global"
        projectName={undefined}
        onSizeChange={(size, next) => {
          sizeChanges.push([size, next]);
          setLayer((prev) => ({ ...prev, [size]: next }));
        }}
        onBatch={setLayer}
        onSetAll={(next) => setLayer((prev) => withAllModelSizes(prev, next))}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  return { container, sizeChanges };
};

const buttons = (root: ParentNode) => Array.from(root.querySelectorAll("button"));

const pickers = (container: HTMLElement) =>
  buttons(container).filter((button) => button.hasAttribute("aria-expanded"));

const click = async (element: HTMLElement | undefined) => {
  expect(element).toBeDefined();
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    await act(async () =>
      element?.dispatchEvent(
        type.startsWith("pointer")
          ? new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })
          : new MouseEvent(type, { bubbles: true, button: 0 }),
      ),
    );
  }
};

const openPicker = async (picker: HTMLElement | undefined) => {
  await click(picker);
  await act(async () => {
    await import("../../../src/components/home/ModelPickerPopup.tsx");
  });
};

const modelRow = (name: string) =>
  Array.from(document.body.querySelectorAll<HTMLElement>("[role='option']")).find(
    (option) => option.textContent?.trim() === name,
  );

describe("withAllModelSizes", () => {
  test("sets every size and keeps budget and review seats", () => {
    const layer: ModelTierConfig = {
      budget: "large",
      small: { ...OPUS, effort: "low" },
      panel: [OPUS],
    };
    const next = sizes.withAllModelSizes(layer, OPUS);
    expect(next.budget).toBe("large");
    expect(next.panel).toEqual([OPUS]);
    for (const size of MODEL_TIER_SIZES) expect(next[size]).toEqual(OPUS);
  });
});

describe("ModelSizesGroup", () => {
  test("closes a size picker as soon as a model is picked", async () => {
    const { container, sizeChanges } = await render();
    const [, nanoPicker] = pickers(container);
    await openPicker(nanoPicker);
    expect(nanoPicker?.getAttribute("aria-expanded")).toBe("true");

    await click(modelRow("Haiku 5.5"));

    expect(sizeChanges).toEqual([["nano", { ...OPUS, model: "claude-haiku-5-5", effort: "low" }]]);
    expect(nanoPicker?.getAttribute("aria-expanded")).toBe("false");
  });

  test("sets only the selected sizes", async () => {
    const { container } = await render();
    const checks = container.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    await act(async () => {
      checks[0]?.click();
    });
    await act(async () => {
      checks[2]?.click();
    });
    expect(container.textContent).toContain("Set 2 selected");
    await openPicker(pickers(container)[0]);
    await click(modelRow("Opus 5.5"));
    expect(container.textContent?.match(/Opus 5\.5/g)?.length).toBe(2);
    expect(container.textContent).toContain("Set all sizes");
  });

  test("Set all sizes applies one pick to every size in a single action", async () => {
    const { container, sizeChanges } = await render();
    expect(container.textContent).toContain("Set all sizes");
    const [setAllPicker] = pickers(container);
    await openPicker(setAllPicker);

    await click(modelRow("Opus 5.5"));

    expect(setAllPicker?.getAttribute("aria-expanded")).toBe("false");
    expect(sizeChanges).toEqual([]);
    expect(container.textContent?.match(/Opus 5\.5/g)?.length).toBe(MODEL_TIER_SIZES.length + 1);
  });
});

test("adds a custom role through the model picker and preserves its key on rename", async () => {
  const { CustomRolesGroup } =
    await import("../../../src/components/settings/CustomRolesGroup.tsx");
  function Harness() {
    const [layer, setLayer] = useState<ModelTierConfig>({});
    const resolved = resolveEffectiveModelTiers({
      ...EMPTY_SCOPED_MODEL_TIERS,
      enabled: true,
      global: layer,
    });
    return (
      <CustomRolesGroup
        roles={resolved.customRoles}
        local={layer.customRoles ?? []}
        scope="global"
        providers={[PROVIDER]}
        onChange={(customRoles) => setLayer({ customRoles })}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  const button = (text: string) =>
    buttons(document.body).find((item) => item.textContent?.trim() === text);
  const typeText = async (index: number, text: string) => {
    const input = document.querySelectorAll("form input")[index];
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      set?.call(input, text);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () =>
    act(async () =>
      document
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  await click(button("Add role"));
  await typeText(0, "API Docs");
  await typeText(1, "Write reference pages");
  await openPicker(button("Choose model"));
  await click(modelRow("Opus 5.5"));
  await submit();
  expect(container.textContent).toContain("API Docs");
  expect(container.textContent).toContain("Opus 5.5");
  await click(button("Edit"));
  await typeText(0, "Guides");
  expect(document.body.textContent).toContain("custom:api-docs");
  await submit();
  expect(container.textContent).toContain("Guides");
});
