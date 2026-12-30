import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { act, useLayoutEffect, useSyncExternalStore } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent } from "../../support/workspaceFixtures.ts";
import { localAgentRows, localThreadRows } from "./fleetMock.ts";

type ClientModule = typeof import("react-dom/client");
type AgentListModule = typeof import("../../../src/components/shell/AgentList.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../../../src/lib/useFleetThreads.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);

// A removed agent's id stays removed for the session, so every test gets its own agents.
let run = 0;
const crew = () => {
  run += 1;
  return {
    ada: makeAgent(`ada-${run}`, "t-ada", { name: "Ada" }),
    bea: makeAgent(`bea-${run}`, "t-bea", { name: "Bea" }),
    cy: makeAgent(`cy-${run}`, "t-cy", { name: "Cy" }),
  };
};

const navigate = mock((_options: unknown) => Promise.resolve());
const listeners = new Set<() => void>();
let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: ClientModule;
let agentList: AgentListModule;
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let motion: typeof import("motion/react");
let root: Root | null = null;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

let failDelete = false;

const removeAgent = async (agentId: string) => {
  if (failDelete) throw new Error("The server refused the removal");
  state = { ...state, agents: state.agents.filter((agent) => agent.id !== agentId) };
  for (const listener of listeners) listener();
};

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    fleetThreads: { ...(await import(FLEET_THREADS)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(FLEET_THREADS, () => ({
    ...originals.fleetThreads,
    useUnifiedThreads: () => ({
      rows: localThreadRows(state),
      loading: state.loading,
      failed: false,
    }),
    useUnifiedAgents: () => ({ rows: localAgentRows(state), loading: state.loading }),
  }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) =>
      useSyncExternalStore(subscribe, () => selector(state)),
    useWorkspaceActions: () => ({
      loadAgentDetail: () => Promise.resolve(),
      loadThreadDetail: () => Promise.resolve(),
      deleteAgent: removeAgent,
      updateAgent: () => Promise.resolve(),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => navigate,
    useRouterState: <T,>({ select }: { select: (s: { location: { pathname: string } }) => T }) =>
      select({ location: { pathname: "/" } }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
  // The dialog loads lazily, and a cold load outlasts the wait after opening it.
  const dialogs = await import("../../../src/components/shell/lazyDialogs.ts");
  await dialogs.LazyConfirmDialog.preload();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  failDelete = false;
  listeners.clear();
  document.body.innerHTML = "";
  localStorage.clear();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(FLEET_THREADS, () => originals.fleetThreads);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderList = async (agents: ReadonlyArray<Agent>) => {
  state = { ...createInitialWorkspaceState(), loading: false, agents };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <threadFilter.ThreadFilterProvider>
        <agentList.AgentList
          filterProjectId={null}
          onFilterChange={() => {}}
          onCreateAgent={() => {}}
        />
      </threadFilter.ThreadFilterProvider>,
    );
  });

  return container;
};

const botRow = (container: HTMLElement, name: string) => {
  const row = [...container.querySelectorAll<HTMLButtonElement>("li > button")].find((button) =>
    button.textContent?.startsWith(name),
  );
  if (row === undefined) throw new Error(`No sidebar row for ${name}`);

  return row;
};

const chooseFromMenu = async (row: HTMLButtonElement, label: string) => {
  row.focus();
  await act(async () => {
    row.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
  });
  const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === label,
  );
  if (item === undefined) throw new Error(`The bot menu has no ${label} item`);
  await act(async () => item.click());
  await settle();
};

const removeFromMenu = async (row: HTMLButtonElement) => {
  await chooseFromMenu(row, "Remove agent");

  const confirm = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((button) => button.textContent === "Remove agent");
  if (confirm === undefined) throw new Error("The Remove agent confirm did not open");
  await act(async () => confirm.click());
  await settle();
};

describe("Remove agent from the sidebar", () => {
  test("moves focus to the next bot row once the removed row is gone", async () => {
    const { ada, bea, cy } = crew();
    const container = await renderList([ada, bea, cy]);
    await removeFromMenu(botRow(container, "Bea"));

    expect(container.textContent).not.toContain("Bea");
    expect(document.activeElement?.textContent).toBe(botRow(container, "Cy").textContent);
  });

  test("moves focus to the previous bot row when the last row is removed", async () => {
    const { ada, bea, cy } = crew();
    const container = await renderList([ada, bea, cy]);
    await removeFromMenu(botRow(container, "Cy"));

    expect(document.activeElement?.textContent).toBe(botRow(container, "Bea").textContent);
  });

  test("moves focus to New agent when the only bot is removed", async () => {
    const container = await renderList([crew().ada]);
    await removeFromMenu(botRow(container, "Ada"));

    expect(document.activeElement?.getAttribute("aria-label")).toBe("New agent");
  });
});

describe("Remove agent when the server refuses", () => {
  test("the confirm closes and the row comes back", async () => {
    failDelete = true;
    const { ada, bea, cy } = crew();
    const container = await renderList([ada, bea, cy]);
    await removeFromMenu(botRow(container, "Bea"));

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(botRow(container, "Bea")).toBeDefined();
  });
});

describe("Hide an agent from the sidebar", () => {
  const hiddenToggle = (container: HTMLElement) =>
    container.querySelector<HTMLButtonElement>("[data-hidden-agents]");

  test("the row moves under Hidden and can be shown again", async () => {
    const { ada, bea, cy } = crew();
    const container = await renderList([ada, bea, cy]);
    expect(hiddenToggle(container)).toBeNull();

    await chooseFromMenu(botRow(container, "Bea"), "Hide from sidebar");
    expect(() => botRow(container, "Bea")).toThrow();
    expect(document.activeElement?.textContent).toBe(botRow(container, "Cy").textContent);
    expect(hiddenToggle(container)?.textContent).toBe("Hidden1");

    await act(async () => hiddenToggle(container)?.click());
    await chooseFromMenu(botRow(container, "Bea"), "Show in sidebar");
    expect(hiddenToggle(container)).toBeNull();
    expect(botRow(container, "Bea")).toBeDefined();
  });

  test("a hidden agent that needs you is marked on the Hidden row", async () => {
    const { ada, bea } = crew();
    const container = await renderList([ada, { ...bea, needsAttention: true }]);
    await chooseFromMenu(botRow(container, "Bea"), "Hide from sidebar");

    expect(hiddenToggle(container)?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "A hidden agent needs you",
    );
  });
});

describe("Bot rows in the sidebar", () => {
  test("every bot row is in the WebKit Tab order", async () => {
    const { ada, bea, cy } = crew();
    const container = await renderList([ada, bea, cy]);
    const rows = [...container.querySelectorAll<HTMLButtonElement>("[data-agent-row]")];

    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.getAttribute("tabindex")).toBe("0");
  });
});
