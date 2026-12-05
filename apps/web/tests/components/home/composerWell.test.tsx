import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { GitBranchInfo, ModelSelection, Project } from "@scuttle/contracts";
import { ProjectId, ProviderId } from "@scuttle/shared/ids";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import {
  ComposerActionRow,
  ComposerBottomBar,
} from "../../../src/components/home/ComposerBottomBar.tsx";
import {
  TRAY_YIELDS_FIRST,
  TRAY_YIELDS_NEXT,
} from "../../../src/components/home/ComposerContextBar.tsx";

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
  test("the send button draws the dotted arrow from the Well design", async () => {
    const container = await mountActions({ running: false, hasDraft: false });
    const arrow = find(container, `${SEND} svg[data-send-arrow]`);
    expect(arrow.querySelectorAll("circle")).toHaveLength(9);
    expect(arrow.querySelector("path, line, polyline")).toBeNull();
    expect(arrow.getAttribute("aria-hidden")).toBe("true");
  });

  test("an idle composer offers Send alone, disabled until there is a draft", async () => {
    const container = await mountActions({ running: false, hasDraft: false });
    expect(container.querySelector(STOP)).toBeNull();
    expect(find(container, SEND).hasAttribute("disabled")).toBe(true);
    expect(find(container, SEND).getAttribute("data-variant")).toBe("secondary");
  });

  test("a running turn with no draft shows only Stop", async () => {
    const container = await mountActions({ running: true, hasDraft: false });
    expect(find(container, STOP).getAttribute("type")).toBe("button");
    expect(container.querySelector(SEND)).toBeNull();
  });

  test("a running turn with a draft keeps Stop to the left of the primary Send", async () => {
    const container = await mountActions({ running: true, hasDraft: true });
    const stop = find(container, STOP);
    const send = find(container, SEND);
    expect(stop.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.parentElement).toBe(send.parentElement);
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
        onAddProject: noop,
      }}
      status={{
        runtime: "local",
        branch: LONG_BRANCH,
        branches: BRANCHES,
        onRuntimeChange: noop,
        onBranchChange: noop,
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
  test("sits narrower than the composer, inset equally on both sides", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    expect(classesOf(tray)).toContain("mx-[max(0.75rem,3%)]");
    expect(classesOf(tray)).toContain("overflow-hidden");
  });

  test("keeps one row and only wraps when the tray is too narrow for it", async () => {
    const row = find(await mountTray(), "[data-composer-tray] > div");
    expect(classesOf(row)).toContain("@max-sm/tray:flex-wrap");
    expect(classesOf(row)).not.toContain("flex-wrap");
  });

  test("every picker can shrink and truncates its label", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    const controls = [
      '[aria-label^="Project:"]',
      '[aria-label^="Runtime:"]',
      '[aria-label^="Branch:"]',
      '[aria-label^="Approvals:"]',
    ].map((selector) => find(tray, selector));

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

  test("a long branch gives way before the project, runtime, and model", async () => {
    const tray = find(await mountTray(), "[data-composer-tray]");
    const first = TRAY_YIELDS_FIRST.split(" ");
    const next = TRAY_YIELDS_NEXT.split(" ");
    expect(classesOf(find(tray, '[aria-label^="Branch:"]'))).toEqual(expect.arrayContaining(first));
    expect(find(tray, '[aria-label^="Branch:"] span').getAttribute("title")).toBe(LONG_BRANCH);

    for (const selector of ['[aria-label^="Project:"]', '[aria-label^="Runtime:"]']) {
      expect(classesOf(find(tray, selector))).toEqual(expect.arrayContaining(next));
    }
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
    const form = composerSurface.match(/<form[\s\S]*?className="([^"]+)"/)?.[1]?.split(" ") ?? [];
    expect(form).toEqual(expect.arrayContaining(["rounded-composer", "border", "border-edge"]));
    expect(form.filter((name) => /^p-|shadow-composer/.test(name))).toEqual([]);
    expect(composerSurface).not.toContain("data-composer-well");
    expect(composerSurface).not.toMatch(/rounded-control bg-canvas/);
  });
});
