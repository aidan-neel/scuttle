import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { act, useLayoutEffect, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { useOpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import { resolveHomeTargetMode } from "../../../src/components/home/newThreadTarget.ts";
import { agentSubtitle } from "../../../src/components/shell/AgentLiveSubtitle.tsx";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const master = makeAgent("master", "primary", {
  name: "Scuttle",
  isDefault: true,
  purpose: "",
  projectName: "No project",
});
const thread = makeThread("primary");
const updateAgent = mock(() => Promise.resolve());
let profile: typeof import("../../../src/components/agents/AgentProfileDialog.tsx");
let picker: typeof import("../../../src/components/home/ComposerContextBar.tsx");
const noop = () => undefined;

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [master],
  threads: [thread],
};
let originals: { router: object; workspace: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let menu: typeof import("../../../src/components/agents/AgentActionsMenu.tsx");
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    router: { ...(await import(ROUTER)) },
    workspace: { ...(await import(WORKSPACE)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(ROUTER, () => ({ ...originals.router, useNavigate: () => noop }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({ updateAgent }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  profile = await import("../../../src/components/agents/AgentProfileDialog.tsx");
  picker = await import("../../../src/components/home/ComposerContextBar.tsx");
  menu = await import("../../../src/components/agents/AgentActionsMenu.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ROUTER, () => originals.router);
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const mount = async (node: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));
  await settle();
};

function Profile({ agent }: { agent: typeof master }) {
  const { returnFocus } = useOpenerReturnFocus();
  return (
    <profile.AgentProfileDialog
      agent={agent}
      open
      onOpenChange={noop}
      onRequestRemove={noop}
      returnFocus={returnFocus}
    />
  );
}

const click = async (selector: string) => {
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`Missing ${selector}`);
  await act(async () => target.click());
  await settle();
};

test("idle master describes its scope or purpose", () => {
  expect(agentSubtitle(master)).toBe("All projects & machines");
  expect(agentSubtitle({ ...master, purpose: "Coordinates projects" })).toBe(
    "Coordinates projects",
  );
});

test("Home follows navigation until the user picks a target", () => {
  expect(resolveHomeTargetMode(master, false, "auto")).toBe("master-agent");
  expect(resolveHomeTargetMode(master, true, "auto")).toBe("new-thread");
  expect(resolveHomeTargetMode(master, false, "project")).toBe("new-thread");
  expect(resolveHomeTargetMode(master, true, "master")).toBe("master-agent");
  expect(resolveHomeTargetMode(null, false, "auto")).toBe("new-thread");
});

for (const isDefault of [true, false]) {
  const agent = { ...master, isDefault };
  test(`header actions respect isDefault=${isDefault}`, async () => {
    await mount(
      <threadFilter.ThreadFilterProvider>
        <menu.AgentHeaderMenu
          agent={agent}
          primaryThread={thread}
          delegations={[]}
          handlers={{ onOpenProfile: noop, onRequestRemove: noop, onOpenWorkers: noop }}
        />
      </threadFilter.ThreadFilterProvider>,
    );
    await click('[aria-label="Scuttle options"]');
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent,
    );
    expect(labels).toContain("Profile");
    for (const label of ["Filter threads", "Copy path", "Remove agent"])
      expect(labels.includes(label)).toBe(!isDefault);
  });

  test(`profile actions respect isDefault=${isDefault}`, async () => {
    await mount(<Profile agent={agent} />);
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog?.querySelector<HTMLInputElement>('[aria-label="Agent name"]');
    if (!input) throw new Error("Missing agent name");
    expect(dialog?.textContent?.includes("Remove agent")).toBe(!isDefault);
    if (!isDefault) return;
    expect(dialog?.textContent).toContain("All projects & machines");
    for (const label of ["Environment", "Runtime", "No project"])
      expect(dialog?.textContent).not.toContain(label);
    expect(input.disabled || input.readOnly).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "Atlas",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click('button[type="submit"]');
    expect(updateAgent).toHaveBeenCalledWith(master.id, expect.objectContaining({ name: "Atlas" }));
    expect(dialog?.textContent).not.toContain("Remove agent");
  });
}

test("project picker shows the renamed master first and labels the selected chip", async () => {
  const onSelect = mock(noop);
  const onSelectScratch = mock(noop);
  const renderPicker = (name: string, selected = true) => (
    <picker.ProjectPicker
      project={{
        projects: [],
        activeProject: null,
        onSelectScratch,
        onSelectProject: noop,
        onAddProject: noop,
        masterAgent: { agent: { ...master, name }, selected, onSelect },
      }}
    />
  );
  await mount(renderPicker("Scuttle"));
  expect(document.querySelector('[aria-label="Project: Scuttle"]')).not.toBeNull();
  await act(async () => root?.render(renderPicker("Atlas")));
  await click('[aria-label="Project: Atlas"]');
  expect(
    [...document.querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent),
  ).toEqual(["Atlas", "No project"]);
  const options = document.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
  await act(async () => options[1]?.click());
  expect(onSelectScratch).toHaveBeenCalledTimes(1);
  await act(async () => root?.render(renderPicker("Atlas", false)));
  await settle();
  await click('[aria-label="Project: No project"]');
  await click('[role="menuitemradio"]');
  expect(onSelect).toHaveBeenCalledTimes(1);
});
