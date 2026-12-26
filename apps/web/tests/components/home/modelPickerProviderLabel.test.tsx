import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { modelFavoriteKey, writeFavoriteModels } from "../../../src/lib/modelFavorites.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type PickerModule = typeof import("../../../src/components/home/ModelPicker.tsx");

const provider = (id: string, kind: ProviderSnapshot["kind"], name: string): ProviderSnapshot => ({
  id: ProviderId.make(id),
  kind,
  name,
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    { slug: "claude-opus-5-5", name: "Opus 5.5", efforts: ["low", "high"], defaultEffort: "high" },
  ],
  checkedAt: "2026-12-08T00:00:00.000Z",
});

const PERSONAL = provider("claude", "claude", "Claude Code");
const WORK = provider("claude-work", "claude", "Claude Work");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

let isoLayoutEffect: Record<string, unknown>;
let motion: typeof import("motion/react");
let client: typeof import("react-dom/client");
let pickers: PickerModule;
let root: Root | null = null;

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

const renderTrigger = async (
  selected: ProviderSnapshot,
  providers: ReadonlyArray<ProviderSnapshot>,
) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <pickers.ModelPicker
        providers={providers}
        selection={{
          providerId: selected.id,
          providerKind: selected.kind,
          model: "claude-opus-5-5",
          effort: "high",
        }}
        onChange={() => {}}
      />,
    ),
  );
  const trigger = container.querySelector("button");
  if (trigger === null) throw new Error("The model picker trigger did not render.");
  return trigger;
};

const open = async (trigger: HTMLButtonElement) => {
  await act(async () => trigger.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};

const favoriteRows = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[role='group'][aria-label='Favorites'] [role='option']",
  ),
];

describe("ModelPicker provider label", () => {
  test("a trigger with two accounts of one kind names the account only in its tooltip", async () => {
    const trigger = await renderTrigger(WORK, [PERSONAL, WORK]);

    expect(trigger.textContent).toBe("Opus 5.5High");
    expect(trigger.getAttribute("title")).toBe("Opus 5.5 · Claude Work");
  });

  test("a trigger for the only account of its kind has no tooltip", async () => {
    const trigger = await renderTrigger(PERSONAL, [PERSONAL]);

    expect(trigger.querySelector("svg")).not.toBeNull();
    expect(trigger.hasAttribute("title")).toBe(false);
  });

  test("favorite rows from two accounts show only the model name and keep the account in the tooltip", async () => {
    writeFavoriteModels(
      [PERSONAL, WORK].map((owner) => modelFavoriteKey(owner.id, "claude-opus-5-5")),
    );

    await open(await renderTrigger(PERSONAL, [PERSONAL, WORK]));

    const rows = favoriteRows();
    expect(rows.map((row) => row.querySelector("[data-model-name]")?.textContent)).toEqual([
      "Opus 5.5",
      "Opus 5.5",
    ]);
    expect(rows.map((row) => row.textContent)).toEqual(["Opus 5.51M", "Opus 5.51M"]);
    expect(rows.map((row) => row.getAttribute("title"))).toEqual([
      "Opus 5.5 · Claude Code",
      "Opus 5.5 · Claude Work",
    ]);
  });

  test("provider tabs for two accounts of one kind name each account", async () => {
    await open(await renderTrigger(WORK, [PERSONAL, WORK]));

    const tabs = [...document.querySelectorAll("button[aria-pressed][title]")];
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "All",
      "Claude Code",
      "Claude Work",
    ]);
    expect(tabs.map((tab) => tab.getAttribute("title"))).toEqual([
      "All",
      "Claude Code",
      "Claude Work",
    ]);
  });

  test("the highlighted row names its account in the tooltip", async () => {
    await open(await renderTrigger(WORK, [PERSONAL, WORK]));

    const highlighted = document.querySelector("[role='option'][aria-selected='true']");
    expect(highlighted?.getAttribute("title")).toBe("Opus 5.5 · Claude Work");
    expect(highlighted?.closest("[role='group']")?.getAttribute("aria-label")).toBe("Claude Work");
  });
});
