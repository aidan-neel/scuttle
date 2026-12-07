import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { GitBranchInfo, ModelSelection, Project } from "@scuttle/contracts";
import { ProjectId, ProviderId } from "@scuttle/shared/ids";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import {
  COMPOSER_SHELF,
  ComposerActionRow,
  ComposerBottomBar,
} from "../../../src/components/home/ComposerBottomBar.tsx";
import {
  TRAY_YIELDS_FIRST,
  TRAY_YIELDS_NEXT,
} from "../../../src/components/home/ComposerContextBar.tsx";
import { NewThreadCheckoutPicker } from "../../../src/components/home/NewThreadCheckoutPicker.tsx";

type ClientModule = typeof import("react-dom/client");

const AT = "2026-12-04T00:00:00.000Z";
const LONG_BRANCH = "feature/composer-well-variant-b-with-a-very-long-descriptive-branch-name";
const SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
};
const PROJECT: Project = {
  id: ProjectId.make("project-1"),
  name: "scuttle-enterprise-monorepo-with-a-long-name",
  path: "/tmp/scuttle-enterprise-monorepo-with-a-long-name",
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: AT,
  updatedAt: AT,
};
const BRANCHES: ReadonlyArray<GitBranchInfo> = [
  { name: LONG_BRANCH, isCurrent: true, isDefault: false, isWorktree: false },
];

const noop = () => undefined;
const homeRoute = await Bun.file(new URL("../../../src/routes/index.tsx", import.meta.url)).text();
const composerSurface = await Bun.file(
  new URL("../../../src/components/home/ComposerSurface.tsx", import.meta.url),
).text();

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return container;
};

const classesOf = (element: Element | null | undefined) => {
  if (!element) throw new Error("Expected an element");
  return element.getAttribute("class")?.split(/\s+/) ?? [];
};

const find = (container: Element, selector: string) => {
  const element = container.querySelector(selector);
  if (element === null) throw new Error(`Nothing matches ${selector}`);
  return element;
};

const mountActions = (state: {
  readonly running: boolean;
  readonly hasDraft: boolean;
  readonly compact?: boolean;
}) =>
  mount(
    <ComposerActionRow
      compact={state.compact ?? false}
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
      running={state.running}
      canSend={state.hasDraft}
      hasDraft={state.hasDraft}
      onStop={noop}
    />,
  );

const SEND = '[aria-label="Send message"]';
const STOP = '[aria-label="Stop running turn"]';

describe("composer send controls", () => {
  test("the send button draws one 2px stroked up-arrow in an 18px glyph", async () => {
    const container = await mountActions({ running: false, hasDraft: false });
    const arrow = find(container, `${SEND} svg[data-send-arrow]`);
    expect(arrow.getAttribute("viewBox")).toBe("0 0 18 18");
    expect(arrow.getAttribute("stroke-width")).toBe("2");
    expect(arrow.querySelectorAll("path")).toHaveLength(1);
    expect(arrow.querySelector("circle")).toBeNull();
    expect(arrow.getAttribute("aria-hidden")).toBe("true");
    expect(classesOf(arrow)).toContain("size-[1.125rem]");
  });

  test("Send and Stop are 30px tiles with a 6px radius and an offset focus ring", async () => {
    const tiles = [
      find(await mountActions({ running: true, hasDraft: true }), SEND),
      find(await mountActions({ running: true, hasDraft: false }), STOP),
    ];
    for (const tile of tiles) {
      expect(classesOf(tile)).toEqual(
        expect.arrayContaining([
          "size-[1.875rem]",
          "rounded-control",
          "focus-visible:outline-2",
          "focus-visible:outline-offset-2",
          "focus-visible:outline-input",
        ]),
      );
    }
  });

  test("an idle composer offers a flat, disabled Send until there is a draft", async () => {
    const container = await mountActions({ running: false, hasDraft: false });
    const send = find(container, SEND);
    expect(container.querySelector(STOP)).toBeNull();
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(send.getAttribute("data-send-state")).toBe("empty");
    expect(classesOf(send)).toEqual(
      expect.arrayContaining(["bg-(--wash)", "text-fg-muted", "data-disabled:opacity-100"]),
    );
  });

  test("a draft turns Send primary, and it sinks to 0.97 when pressed", async () => {
    const container = await mountActions({ running: false, hasDraft: true });
    const send = find(container, SEND);
    expect(send.getAttribute("data-send-state")).toBe("ready");
    expect(send.getAttribute("data-variant")).toBe("primary");
    expect(send.hasAttribute("disabled")).toBe(false);
    expect(classesOf(send)).toContain("active:scale-[0.97]");
  });

  test("a running turn with no draft turns the send slot into Stop", async () => {
    const container = await mountActions({ running: true, hasDraft: false });
    expect(find(container, STOP).getAttribute("type")).toBe("button");
    expect(container.querySelector(SEND)).toBeNull();
  });

  test("Stop is neutral glass with a red glyph and a danger tint on hover", async () => {
    const stop = find(await mountActions({ running: true, hasDraft: false }), STOP);
    expect(classesOf(stop)).toEqual(
      expect.arrayContaining(["bg-(--wash)", "text-danger", "hover:bg-danger/14"]),
    );
    expect(classesOf(stop).some((name) => name.startsWith("bg-danger"))).toBe(false);
    expect(classesOf(find(stop, "[data-stop-glyph]"))).toEqual(
      expect.arrayContaining(["size-2.5", "bg-current"]),
    );
  });

  test("a running turn with a draft shows only the primary Send, which steers the run", async () => {
    const container = await mountActions({ running: true, hasDraft: true });
    const send = find(container, SEND);
    expect(container.querySelector(STOP)).toBeNull();
    expect(send.getAttribute("type")).toBe("submit");
    expect(send.getAttribute("data-variant")).toBe("primary");
    expect(send.hasAttribute("disabled")).toBe(false);
  });

  test("only a compact composer moves its actions onto the draft's line", async () => {
    const compact = await mountActions({ running: false, hasDraft: true, compact: true });
    const trailing = find(compact, SEND).closest("div.ml-auto");
    expect(classesOf(trailing)).toContain("@lg/composer:order-2");
    await act(async () => root?.unmount());

    const roomy = await mountActions({ running: false, hasDraft: true });
    expect(classesOf(find(roomy, SEND).closest("div.ml-auto"))).not.toContain(
      "@lg/composer:order-2",
    );
  });
});

const mountTray = () =>
  mount(
    <ComposerBottomBar
      project={{
        projects: [PROJECT],
        activeProject: PROJECT,
        onSelectProject: noop,
        onSelectScratch: noop,
        onAddProject: noop,
      }}
      status={{
        runtime: "worktree",
        locationSlot: (
          <NewThreadCheckoutPicker
            checkout={{
              mode: "new-worktree",
              setMode: noop,
              worktrees: [],
              loadingWorktrees: false,
              worktree: null,
              setWorktreePath: noop,
              fields: () => ({ runtime: "worktree", branch: LONG_BRANCH }),
            }}
            branches={BRANCHES}
            branch={LONG_BRANCH}
            onBranchChange={noop}
          />
        ),
      }}
      contextUsage={undefined}
      providers={[]}
      modelSelection={SELECTION}
      onModelSelectionChange={noop}
      runtimeMode="auto"
      onRuntimeModeChange={noop}
    />,
  );

describe("composer tray", () => {
  test("sits under the composer on a transparent background with no shelf box", async () => {
    const tray = classesOf(find(await mountTray(), "[data-composer-tray]"));
    const box = [...COMPOSER_SHELF.split(" "), "-mt-2", "overflow-hidden"];
    expect(tray.filter((name) => box.includes(name) || name.startsWith("rounded"))).toEqual([]);
    expect(tray.some((name) => name.includes("font-mono"))).toBe(false);
  });

  test("keeps one row and only wraps when the tray is too narrow for it", async () => {
    const row = find(await mountTray(), "[data-composer-tray] > div");
    expect(classesOf(row)).toContain("@max-sm/tray:flex-wrap");
    expect(classesOf(row)).not.toContain("flex-wrap");
  });

  test("every picker can shrink and truncates its label", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    const controls = ['[aria-label^="Project:"]', '[aria-label^="Checkout:"]'].map((selector) =>
      find(tray, selector),
    );

    for (const control of controls) {
      const label = control.getAttribute("aria-label");
      expect({ label, pinned: classesOf(control).includes("shrink-0") }).toEqual({
        label,
        pinned: false,
      });
      expect({ label, truncates: classesOf(find(control, "span")) }).toEqual({
        label,
        truncates: expect.arrayContaining(["min-w-0", "truncate"]),
      });
    }
  });

  test("holds three controls: project, checkout with branch, and model", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    const names = [...tray.querySelectorAll("button")].map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(names).toEqual([
      `Project: ${PROJECT.name}`,
      `Checkout: New worktree · ${LONG_BRANCH}`,
      expect.stringContaining(SELECTION.model),
    ]);
  });

  test("tray controls fill only on hover, never on press or while their menu is open", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    for (const button of tray.querySelectorAll("button")) {
      const fills = classesOf(button).filter((name) =>
        /^(hover|active|focus|data-popup-open):bg-/.test(name),
      );
      expect({ label: button.getAttribute("aria-label"), fills }).toEqual({
        label: button.getAttribute("aria-label"),
        fills: ["hover:bg-(--wash)"],
      });
      expect(classesOf(button)).toContain("focus-visible:shadow-focus");
    }
  });

  test("a long branch gives way before the project and model", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    const first = TRAY_YIELDS_FIRST.split(" ");
    const next = TRAY_YIELDS_NEXT.split(" ");
    const checkout = find(tray, '[aria-label^="Checkout:"]');
    expect(classesOf(checkout)).toEqual(expect.arrayContaining(first));
    expect(find(checkout, "span").getAttribute("title")).toBe(LONG_BRANCH);
    expect(classesOf(find(tray, '[aria-label^="Project:"]'))).toEqual(expect.arrayContaining(next));
    const model = [...tray.querySelectorAll("button")].find((button) =>
      button.textContent.includes(SELECTION.model),
    );
    expect(classesOf(model?.parentElement)).toEqual(
      expect.arrayContaining(["shrink-[1e6]", "[&_[data-model-account]]:shrink-[1e6]"]),
    );
  });
});

describe("new-thread hero", () => {
  test("renders the Scuttle logo above the composer", () => {
    expect(homeRoute).toContain("<Composer\n");
    expect(homeRoute).toContain("<ScuttleLogo");
    expect(homeRoute.indexOf("<ScuttleLogo")).toBeLessThan(homeRoute.indexOf("<Composer\n"));
  });
});

describe("composer card", () => {
  test("draws one 1px edge with no padded frame or nested well inside it", () => {
    const form = composerSurface.match(/<form[\s\S]*?"(relative [^"]+)"/)?.[1]?.split(" ") ?? [];
    expect(form).toEqual(expect.arrayContaining(["rounded-composer", "border", "border-edge"]));
    expect(form.filter((name) => /^p-|shadow-composer/.test(name))).toEqual([]);
    expect(composerSurface).not.toContain("data-composer-well");
    expect(composerSurface).not.toMatch(/rounded-control bg-canvas/);
  });
});
