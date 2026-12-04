import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { EffortLevel, ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { flattenSections } from "../../../src/components/home/ComposerPalette.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type PaletteModule = typeof import("../../../src/components/home/useComposerPalette.ts");
type PaletteState = ReturnType<PaletteModule["useComposerPalette"]>;

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const model = (slug: string, name: string): ProviderSnapshot["models"][number] => ({
  slug,
  name,
  efforts: ["low", "medium", "high", "xhigh"],
  defaultEffort: "high",
});

const PROVIDER: ProviderSnapshot = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "claude",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [model("claude-opus-5-5", "Claude Opus 5.5"), model("opus-mini", "Opus Mini")],
  checkedAt: "2026-12-04T00:00:00.000Z",
};

const selection = (slug: string, effort: EffortLevel): ModelSelection => ({
  providerId: PROVIDER.id,
  providerKind: "claude",
  model: slug,
  effort,
});

let originalWorkspace: object;
let client: ClientModule;
let palettes: PaletteModule;
let root: Root | null = null;
let palette: PaletteState | null = null;
let setText: (text: string) => void = () => undefined;
let picked: ModelSelection[] = [];

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  const state: WorkspaceState = createInitialWorkspaceState();
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({ listDirectory: () => Promise.resolve({ entries: [] }) }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  palettes = await import("../../../src/components/home/useComposerPalette.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  palette = null;
  picked = [];
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const noop = () => undefined;

function Harness({ modelSelection }: { readonly modelSelection: ModelSelection }) {
  const [text, setEditorText] = useState("");
  setText = setEditorText;
  palette = palettes.useComposerPalette({
    caret: { nodeKey: "n1", text, offset: text.length },
    ops: {
      replaceWithEmbed: noop,
      replaceWithText: (trigger, start, inserted) =>
        setEditorText(text.slice(0, start) + inserted + text.slice(trigger.end)),
      insertTrigger: (char) => setEditorText(text + char),
    },
    filesRoot: undefined,
    focused: true,
    slash: {
      providers: [PROVIDER],
      modelSelection,
      onModelSelectionChange: (next) => picked.push(next),
      interactionMode: "default",
      onInteractionModeChange: noop,
      onCompact: noop,
      onNewThread: noop,
    },
  });

  return null;
}

const mount = async (modelSelection: ModelSelection) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness modelSelection={modelSelection} />));
};

const type = async (text: string) => {
  await act(async () => setText(text));
};

const press = async (key: string) => {
  await act(async () => {
    palette?.handleKeyDown(new KeyboardEvent("keydown", { key, cancelable: true }));
  });
};

const highlighted = () => {
  const content = palette?.content;
  if (content == null || palette === null) throw new Error("Expected an open palette");

  return flattenSections(content.sections)[palette.activeIndex]?.label;
};

const openReasoning = async () => {
  await type("/re");
  await press("Enter");
};

const openModel = async () => {
  await type("/mo");
  await press("Enter");
};

describe("slash submenu highlight", () => {
  for (const [effort, label] of [
    ["high", "High"],
    ["xhigh", "Extra High"],
    ["medium", "Medium"],
  ] as const) {
    test(`opens the Reasoning submenu on the current ${effort} effort, so Enter keeps it`, async () => {
      await mount(selection("claude-opus-5-5", effort));
      await openReasoning();

      expect(palette?.content?.title).toBe("Reasoning · Claude Opus 5.5");
      expect(highlighted()).toBe(label);

      await press("Enter");

      expect(picked.map((next) => next.effort)).toEqual([effort]);
    });
  }

  test("opens the Model submenu on the current model when it is not first", async () => {
    await mount(selection("opus-mini", "high"));
    await openModel();

    expect(palette?.activeIndex).toBe(1);
    expect(highlighted()).toBe("Opus Mini");

    await press("Enter");

    expect(picked.map((next) => next.model)).toEqual(["opus-mini"]);
  });

  test("moves the highlight to the top-ranked match once a filter is typed", async () => {
    await mount(selection("claude-opus-5-5", "medium"));
    await openReasoning();
    await type("/e");

    expect(palette?.activeIndex).toBe(0);
    expect(highlighted()).toBe("Extra High");
  });

  test("moves the Model highlight to the top-ranked match for a filter", async () => {
    await mount(selection("claude-opus-5-5", "high"));
    await openModel();
    await type("/op");

    expect(palette?.activeIndex).toBe(0);
    expect(highlighted()).toBe("Opus Mini");
  });

  test("returns to the current value after the filter is cleared", async () => {
    await mount(selection("claude-opus-5-5", "medium"));
    await openReasoning();
    await press("ArrowUp");
    await type("/e");
    await type("/");

    expect(highlighted()).toBe("Medium");
  });

  test("returns to the current value when the submenu is left and re-entered", async () => {
    await mount(selection("claude-opus-5-5", "high"));
    await openReasoning();
    await press("ArrowDown");

    expect(highlighted()).toBe("Extra High");

    await press("Backspace");

    expect(palette?.content?.title).toBeUndefined();

    await openReasoning();

    expect(highlighted()).toBe("High");
  });

  test("still moves with the arrow keys from the current value", async () => {
    await mount(selection("claude-opus-5-5", "high"));
    await openReasoning();
    await press("ArrowUp");

    expect(highlighted()).toBe("Medium");

    await press("ArrowDown");
    await press("ArrowDown");

    expect(highlighted()).toBe("Extra High");
  });

  test("falls back to the first model when the current one is not listed", async () => {
    await mount(selection("retired-model", "high"));
    await openModel();

    expect(palette?.activeIndex).toBe(0);
    expect(highlighted()).toBe("Claude Opus 5.5");
  });

  test("keeps the root highlight on Reasoning after Back from its submenu", async () => {
    await mount(selection("claude-opus-5-5", "high"));
    await type("/");
    await press("ArrowDown");
    await press("ArrowDown");
    await press("Enter");

    expect(highlighted()).toBe("High");

    await press("Backspace");

    expect(highlighted()).toBe("Reasoning");
  });

  test("keeps the root menu on its first item", async () => {
    await mount(selection("opus-mini", "high"));
    await type("/");

    expect(palette?.activeIndex).toBe(0);
    expect(highlighted()).toBe("Plan mode");
  });
});
