import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type PickerModule = typeof import("../../../src/components/home/ModelPicker.tsx");

const model = (slug: string, name: string): ProviderSnapshot["models"][number] => ({
  slug,
  name,
  efforts: ["low", "medium", "high"],
  defaultEffort: "high",
});

const provider = (
  id: string,
  kind: ProviderSnapshot["kind"],
  models: ProviderSnapshot["models"],
): ProviderSnapshot => ({
  id: ProviderId.make(id),
  kind,
  name: id,
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models,
  checkedAt: "2026-12-04T00:00:00.000Z",
});

const CLAUDE = provider("claude", "claude", [
  model("claude-opus-5-5", "Opus 5.5"),
  model("claude-sonnet-5-5", "Sonnet 5.5"),
  model("claude-haiku-5-5", "Haiku 5.5"),
]);
const CODEX = provider("codex", "codex", [
  model("gpt-6", "GPT-6"),
  model("gpt-6-mini", "GPT-6 Mini"),
]);

const selectionOf = (owner: ProviderSnapshot, slug: string): ModelSelection => ({
  providerId: owner.id,
  providerKind: owner.kind,
  model: slug,
  effort: "high",
});

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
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

function Harness({
  providers,
  initial,
}: {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly initial: ModelSelection | null;
}) {
  const [selection, setSelection] = useState(initial);
  return (
    <pickers.ModelPicker
      providers={providers}
      selection={selection}
      onChange={(next) => {
        picked.push(next);
        setSelection(next);
      }}
    />
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

const searchInput = () => document.querySelector<HTMLInputElement>("input[role='combobox']");

const openPicker = async (
  initial: ModelSelection | null,
  providers: ReadonlyArray<ProviderSnapshot> = [CLAUDE],
) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness providers={providers} initial={initial} />));
  const trigger = container.querySelector("button");
  if (trigger === null) throw new Error("The model picker trigger did not render.");
  await act(async () => trigger.click());
  const deadline = performance.now() + 2_000;
  do {
    await settle();
  } while (searchInput() === null && performance.now() < deadline);
  const input = searchInput();
  if (input === null) throw new Error("The model picker did not open its search input.");
  return { trigger, input };
};

const options = () => [...document.querySelectorAll<HTMLElement>("[role='option']")];

const modelName = (option: HTMLElement) =>
  option.querySelector("[data-model-name]")?.textContent ?? "";

const providerTab = (name: string) => {
  const tab = document.querySelector<HTMLElement>(`button[aria-pressed][aria-label='${name}']`);
  if (tab === null) throw new Error(`No ${name} provider tab.`);
  return tab;
};

const activeOption = () => {
  const active = options().filter((option) => option.getAttribute("aria-selected") === "true");
  expect(active).toHaveLength(1);
  const [only] = active;
  if (only === undefined) throw new Error("No model row is highlighted.");
  expect(searchInput()?.getAttribute("aria-activedescendant")).toBe(only.id);
  return modelName(only);
};

const press = async (key: string, init: KeyboardEventInit = {}) => {
  const input = searchInput();
  if (input === null) throw new Error("The search input is gone.");
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => input.dispatchEvent(event));
  return event;
};

const type = async (text: string) => {
  const input = searchInput();
  if (input === null) throw new Error("The search input is gone.");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const optionNamed = (name: string) => {
  const match = options().find((option) => modelName(option) === name);
  if (match === undefined) throw new Error(`No "${name}" row in the model list.`);
  return match;
};

describe("ModelPicker search input", () => {
  test("turns off autocorrect, autocapitalize, autocomplete and spellcheck", async () => {
    const { input } = await openPicker(null);

    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
  });

  test("is a combobox that controls the model listbox", async () => {
    const { input } = await openPicker(null);
    const listbox = document.getElementById(input.getAttribute("aria-controls") ?? "");

    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(listbox?.getAttribute("role")).toBe("listbox");
    expect(options().every((option) => listbox?.contains(option) === true)).toBe(true);
    expect(options().every((option) => option.tabIndex < 0)).toBe(true);
  });
});

describe("ModelPicker keyboard navigation", () => {
  test("opens with the current model highlighted", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-sonnet-5-5"));

    expect(activeOption()).toBe("Sonnet 5.5");
  });

  test("opens on the first model when nothing is selected", async () => {
    await openPicker(null);

    expect(activeOption()).toBe("Opus 5.5");
  });

  test("ArrowDown and ArrowUp move the highlight and wrap at both ends", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await press("ArrowDown");
    expect(activeOption()).toBe("Sonnet 5.5");
    await press("ArrowDown");
    expect(activeOption()).toBe("Haiku 5.5");
    await press("ArrowDown");
    expect(activeOption()).toBe("Opus 5.5");
    await press("ArrowUp");
    expect(activeOption()).toBe("Haiku 5.5");
    expect(picked).toEqual([]);
  });

  test("Enter picks the highlighted model and closes the picker", async () => {
    const { trigger } = await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await press("ArrowDown");
    await press("ArrowDown");
    const enter = await press("Enter");
    await settle();

    expect(enter.defaultPrevented).toBe(true);
    expect(picked).toEqual([selectionOf(CLAUDE, "claude-haiku-5-5")]);
    expect(searchInput()).toBeNull();
    expect(trigger.textContent).toContain("Haiku 5.5");
  });

  test("typing a filter moves the highlight to the first match", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await type("sonnet");

    expect(options().map(modelName)).toEqual(["Sonnet 5.5"]);
    expect(activeOption()).toBe("Sonnet 5.5");
  });

  test("sonnet then Enter picks the Sonnet model", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await type("sonnet");
    await press("Enter");

    expect(picked).toEqual([selectionOf(CLAUDE, "claude-sonnet-5-5")]);
  });

  test("sonnet then ArrowDown and Enter still picks the Sonnet model", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await type("sonnet");
    await press("ArrowDown");
    await press("Enter");

    expect(picked).toEqual([selectionOf(CLAUDE, "claude-sonnet-5-5")]);
  });

  test("a filter with several matches starts on the first and Enter follows the arrows", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-haiku-5-5"));

    await type("5.5");
    expect(activeOption()).toBe("Opus 5.5");
    await press("ArrowDown");
    await press("Enter");

    expect(picked).toEqual([selectionOf(CLAUDE, "claude-sonnet-5-5")]);
  });

  test("Enter with no matching model keeps the picker open and picks nothing", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await type("zzzz");
    const enter = await press("Enter");

    expect(enter.defaultPrevented).toBe(true);
    expect(options()).toHaveLength(0);
    expect(searchInput()?.hasAttribute("aria-activedescendant")).toBe(false);
    expect(picked).toEqual([]);
    expect(searchInput()).not.toBeNull();
  });

  test("Enter while an IME composition is active picks nothing", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await press("Enter", { isComposing: true });

    expect(picked).toEqual([]);
  });

  test("a provider tab moves the highlight to that provider's first model", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-sonnet-5-5"), [CLAUDE, CODEX]);
    const codexTab = providerTab("codex");

    await act(async () => codexTab.click());
    expect(activeOption()).toBe("GPT-6");
    await press("ArrowDown");
    await press("Enter");

    expect(picked).toEqual([selectionOf(CODEX, "gpt-6-mini")]);
  });

  test("a favorited model listed twice is highlighted one copy at a time", async () => {
    localStorage.setItem("scuttle.favoriteModels.v1", JSON.stringify(["claude::claude-haiku-5-5"]));
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));
    const ids = options().map((option) => option.id);

    const groupOfActive = () =>
      document
        .getElementById(searchInput()?.getAttribute("aria-activedescendant") ?? "")
        ?.closest("[role='group']")
        ?.getAttribute("aria-label");

    expect(new Set(ids).size).toBe(ids.length);
    expect(options().map(modelName)).toEqual(["Haiku 5.5", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
    expect(activeOption()).toBe("Opus 5.5");
    await press("ArrowUp");
    expect(activeOption()).toBe("Haiku 5.5");
    expect(groupOfActive()).toBe("Favorites");
    await press("ArrowUp");
    expect(activeOption()).toBe("Haiku 5.5");
    expect(groupOfActive()).toBe("claude");
  });
});

describe("ModelPicker rows", () => {
  test("each row ends with its model's context window", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-sonnet-5-5"), [CLAUDE, CODEX]);

    expect(optionNamed("Opus 5.5").lastElementChild?.textContent).toBe("1M");
    expect(optionNamed("GPT-6").lastElementChild?.textContent).toBe("400K");
  });

  test("the star favorites a model without picking it, closing the picker or taking focus", async () => {
    const { input } = await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));
    const star = (label: string) => {
      const button = document.querySelector<HTMLElement>(`button[aria-label='${label}']`);
      if (button === null) throw new Error(`No "${label}" button.`);
      return button;
    };
    const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    const add = star("Add Haiku 5.5 to favorites");
    await act(async () => add.dispatchEvent(mousedown));
    await act(async () => add.click());

    expect(add.tabIndex).toBe(-1);
    expect(mousedown.defaultPrevented).toBe(true);
    expect(options().map(modelName)).toEqual(["Haiku 5.5", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);

    await act(async () => star("Remove Haiku 5.5 from favorites").click());

    expect(options().map(modelName)).toEqual(["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
    expect(picked).toEqual([]);
    expect(document.activeElement).toBe(input);
  });
});

describe("ModelPicker pointer and Escape", () => {
  test("pressing a provider tab keeps focus in the search input", async () => {
    const { input } = await openPicker(selectionOf(CLAUDE, "claude-sonnet-5-5"), [CLAUDE, CODEX]);
    const codexTab = providerTab("codex");
    const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    await act(async () => codexTab.dispatchEvent(mousedown));

    expect(mousedown.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  test("hovering a row moves the highlight there and Enter picks it", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await act(async () =>
      optionNamed("Haiku 5.5").dispatchEvent(new MouseEvent("mousemove", { bubbles: true })),
    );
    expect(activeOption()).toBe("Haiku 5.5");
    await press("ArrowUp");
    expect(activeOption()).toBe("Sonnet 5.5");
    await press("Enter");

    expect(picked).toEqual([selectionOf(CLAUDE, "claude-sonnet-5-5")]);
  });

  test("pressing a row keeps focus in the search input", async () => {
    const { input } = await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));
    const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    await act(async () => optionNamed("Sonnet 5.5").dispatchEvent(mousedown));

    expect(mousedown.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  test("clicking a row picks that model and closes the picker", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await act(async () => optionNamed("Sonnet 5.5").click());
    await settle();

    expect(picked).toEqual([selectionOf(CLAUDE, "claude-sonnet-5-5")]);
    expect(searchInput()).toBeNull();
  });

  test("Escape closes the picker without changing the model", async () => {
    await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await press("ArrowDown");
    await press("Escape");
    await settle();

    expect(searchInput()).toBeNull();
    expect(picked).toEqual([]);
  });

  test("reopening forgets the old filter and highlight", async () => {
    const { trigger } = await openPicker(selectionOf(CLAUDE, "claude-opus-5-5"));

    await type("haiku");
    await press("Escape");
    await settle();
    await act(async () => trigger.click());
    await settle();

    expect(searchInput()?.value).toBe("");
    expect(activeOption()).toBe("Opus 5.5");
  });
});
