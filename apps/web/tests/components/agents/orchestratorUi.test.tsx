import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { AgentId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { useOpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import {
  AUTO_TARGET,
  orderedOrchestrators,
  type OrchestratorRow,
  resolveHomeOrchestrator,
} from "../../../src/components/home/newThreadTarget.ts";
import { agentSubtitle } from "../../../src/components/shell/AgentLiveSubtitle.tsx";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const orchestrator = makeAgent("orchestrator", "primary", {
  name: "Scuttle",
  kind: "orchestrator",
  purpose: "",
  projectName: "No project",
});
const thread = makeThread("primary");
const updateAgent = mock(() => Promise.resolve());
let profile: typeof import("../../../src/components/agents/AgentProfileDialog.tsx");
let picker: typeof import("../../../src/components/home/ProjectPicker.tsx");
const noop = () => undefined;

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [orchestrator],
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
  picker = await import("../../../src/components/home/ProjectPicker.tsx");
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

function Profile({ agent }: { agent: typeof orchestrator }) {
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

const NONE_HIDDEN: ReadonlySet<string> = new Set();

test("idle orchestrator describes its scope or purpose", () => {
  expect(agentSubtitle(orchestrator)).toBe("All projects & machines");
  expect(agentSubtitle({ ...orchestrator, purpose: "Coordinates projects" })).toBe(
    "Coordinates projects",
  );
});

const row = (agent: Agent): OrchestratorRow => ({
  kind: "live",
  location: "local",
  agent,
  controller: null,
  environment: null,
  hostName: null,
  online: true,
});

test("Home follows navigation until the user picks a target", () => {
  const rows = [row(orchestrator)];
  const second = row({ ...orchestrator, id: AgentId.make("second") });
  const picked = { kind: "agent", agentId: second.agent.id } as const;

  expect(resolveHomeOrchestrator(rows, false, AUTO_TARGET, NONE_HIDDEN)).toBe(rows[0] ?? null);
  expect(resolveHomeOrchestrator(rows, true, AUTO_TARGET, NONE_HIDDEN)).toBeNull();
  expect(resolveHomeOrchestrator(rows, false, { kind: "project" }, NONE_HIDDEN)).toBeNull();
  expect(resolveHomeOrchestrator([...rows, second], true, picked, NONE_HIDDEN)).toBe(second);
  expect(resolveHomeOrchestrator([], false, AUTO_TARGET, NONE_HIDDEN)).toBeNull();
});

test("Home skips a hidden orchestrator until it is picked by hand", () => {
  const rows = [row(orchestrator)];
  const hidden = new Set<string>([orchestrator.id]);
  const picked = { kind: "agent", agentId: orchestrator.id } as const;

  expect(resolveHomeOrchestrator(rows, false, AUTO_TARGET, hidden)).toBeNull();
  expect(resolveHomeOrchestrator(rows, false, picked, hidden)).toBe(rows[0] ?? null);
});

test("Home falls back when the picked orchestrator is removed", () => {
  const rows = [row(orchestrator)];
  const removed = { kind: "agent", agentId: AgentId.make("removed") } as const;

  expect(resolveHomeOrchestrator(rows, false, removed, NONE_HIDDEN)).toBe(rows[0] ?? null);
  expect(resolveHomeOrchestrator([], false, removed, NONE_HIDDEN)).toBeNull();
});

test("Home prefers a pinned orchestrator, then the oldest, and ignores project agents", () => {
  const lead = row(makeAgent("lead", "lead-thread"));
  const older = row({
    ...orchestrator,
    id: AgentId.make("older"),
    createdAt: "2020-01-01T00:00:00.000Z",
  });
  const pinned = row({ ...orchestrator, id: AgentId.make("pinned"), pinned: true });

  expect(
    orderedOrchestrators([lead, row(orchestrator), older, pinned]).map((r) => r.agent.id),
  ).toEqual([pinned.agent.id, older.agent.id, orchestrator.id]);
});

for (const kind of ["orchestrator", "lead"] as const) {
  const agent = { ...orchestrator, kind };
  const ownsProject = kind === "lead";
  test(`header actions fit a ${kind}`, async () => {
    await mount(
      <threadFilter.ThreadFilterProvider>
        <menu.AgentHeaderMenu
          agent={agent}
          primaryThread={thread}
          handlers={{
            onOpenProfile: noop,
            onRequestRemove: noop,
            onOpenWorkers: noop,
            onToggleHidden: noop,
          }}
        />
      </threadFilter.ThreadFilterProvider>,
    );
    await click('[aria-label="Scuttle options"]');
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent,
    );
    expect(labels).toContain("Profile");
    expect(labels).toContain("Remove agent");
    for (const label of ["Show only this project", "Copy path"])
      expect(labels.includes(label)).toBe(ownsProject);
  });

  test(`profile fits a ${kind}`, async () => {
    await mount(<Profile agent={agent} />);
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog?.querySelector<HTMLInputElement>('[aria-label="Agent name"]');
    if (!input) throw new Error("Missing agent name");
    expect(dialog?.textContent).toContain("Remove agent");
    if (ownsProject) return;
    expect(dialog?.textContent).toContain("All projects & machines");
    for (const label of ["Default environment", "Runtime", "No project"])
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
    expect(updateAgent).toHaveBeenCalledWith(
      orchestrator.id,
      expect.objectContaining({ name: "Atlas" }),
    );
  });
}

test("project picker lists every orchestrator first and labels the selected chip", async () => {
  const harbor = { ...orchestrator, id: AgentId.make("harbor"), name: "Harbor" };
  const onSelect = mock((_agent: Agent) => undefined);
  const onSelectScratch = mock(noop);
  const renderPicker = (name: string, selected = true) => (
    <picker.ProjectPicker
      project={{
        projects: [],
        activeProject: null,
        onSelectScratch,
        onSelectProject: noop,
        onAddProject: noop,
        orchestrators: {
          rows: [row({ ...orchestrator, name }), row(harbor)],
          selected: selected ? { ...orchestrator, name } : null,
          onSelect,
        },
      }}
    />
  );
  await mount(renderPicker("Scuttle"));
  expect(document.querySelector('[aria-label="Project: Scuttle"]')).not.toBeNull();
  await act(async () => root?.render(renderPicker("Atlas")));
  await click('[aria-label="Project: Atlas"]');
  expect(
    [...document.querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent),
  ).toEqual(["Atlas", "Harbor", "No project"]);
  const options = document.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
  await act(async () => options[2]?.click());
  expect(onSelectScratch).toHaveBeenCalledTimes(1);
  await act(async () => root?.render(renderPicker("Atlas", false)));
  await settle();
  await click('[aria-label="Project: No project"]');
  await act(async () =>
    document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[1]?.click(),
  );
  expect(onSelect).toHaveBeenCalledWith(harbor);
});
