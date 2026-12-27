import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { linkOf, makeAgent, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";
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

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
const IDLE = makeAgent("idle", "t-idle", { name: "Idle" });

const delegation = (n: number, status: AgentDelegation["status"]) =>
  makeDelegation(`d${n}`, {
    parentThreadId: SIVI.primaryThreadId,
    childThreadId: ThreadId.make(`worker-${n}`),
    title: `Task ${n}`,
    status,
  });

const navigate = mock((_options: unknown) => Promise.resolve());
let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: ClientModule;
let agentList: AgentListModule;
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let motion: typeof import("motion/react");
let root: Root | null = null;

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
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      loadAgentDetail: () => Promise.resolve(),
      loadThreadDetail: () => Promise.resolve(),
      deleteAgent: () => Promise.resolve(),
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
  await dialogs.LazyAgentWorkersModal.preload();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  navigate.mockClear();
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

const renderList = async (
  agents: ReadonlyArray<Agent>,
  delegations: ReadonlyArray<AgentDelegation>,
  threads: ReadonlyArray<Thread> = [
    makeThread("worker-1", { costUsd: 2.5 }),
    makeThread("worker-2"),
  ],
) => {
  state = {
    ...createInitialWorkspaceState(),
    loading: false,
    agents,
    threads,
    delegationLinks: delegations.map((d) => linkOf(d)),
  };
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

const botRow = (container: HTMLElement, name: string): HTMLButtonElement => {
  const row = [...container.querySelectorAll<HTMLButtonElement>("li > button")].find((button) =>
    button.textContent?.startsWith(name),
  );
  if (row === undefined) throw new Error(`No sidebar row for ${name}`);
  return row;
};

const openWorkersFromMenu = async (row: HTMLButtonElement) => {
  await act(async () => {
    row.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
  });
  const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.startsWith("Workers"),
  );
  if (item === undefined) throw new Error("The bot menu has no Workers item");
  const count = item.textContent?.slice("Workers".length);
  await act(async () => item.click());
  await act(async () => {});
  return count;
};

const workerRows = () => [...document.body.querySelectorAll("button[data-worker-thread-id]")];

describe("AgentList workers", () => {
  test("keeps worker rows out of the sidebar", async () => {
    const container = await renderList(
      [SIVI],
      [delegation(1, "completed"), delegation(2, "running")],
    );
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.textContent).not.toContain("Task 1");
    expect(container.textContent).not.toContain("workers");
    expect(workerRows()).toHaveLength(0);
  });

  test("opens a Workers modal from the bot menu with active workers first", async () => {
    const container = await renderList(
      [SIVI],
      [delegation(1, "completed"), delegation(2, "running")],
    );
    expect(await openWorkersFromMenu(botRow(container, "Sivi"))).toBe("2");
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Sivi workers");
    expect(workerRows().map((row) => row.textContent)).toEqual([
      "Task 2Claude Opus 5.5—Running",
      "Task 1Claude Opus 5.5$2.50Done",
    ]);
  });

  test("shows an empty state for a bot with no workers", async () => {
    const container = await renderList([SIVI, IDLE], [delegation(1, "running")]);
    expect(await openWorkersFromMenu(botRow(container, "Idle"))).toBe("0");
    expect(workerRows()).toHaveLength(0);
    expect(document.body.textContent).toContain("Idle has not started any workers yet.");
  });

  test("opens the clicked worker thread and closes the modal", async () => {
    const container = await renderList(
      [SIVI],
      [delegation(1, "completed"), delegation(2, "running")],
    );
    await openWorkersFromMenu(botRow(container, "Sivi"));
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-worker-thread-id="worker-1"]')?.click();
    });
    await act(async () => {});
    expect(navigate).toHaveBeenCalledWith({
      to: "/threads/$threadId",
      params: { threadId: "worker-1" },
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});

const WAITING: Thread["status"] = { kind: "needs-input", approvalId: ApprovalId.make("ap-1") };
const RUNNING: Thread["status"] = {
  kind: "running",
  startedAt: "2026-12-04T10:00:00.000Z",
  phase: "working",
};
const BUSY_SIVI = { ...SIVI, activeDelegationCount: 2 };

const renderCrew = (first: Thread["status"], second: Thread["status"]) =>
  renderList(
    [BUSY_SIVI],
    [delegation(1, "running"), delegation(2, "running")],
    [makeThread("worker-1", { status: first }), makeThread("worker-2", { status: second })],
  );

const rowText = (container: HTMLElement) => botRow(container, "Sivi").textContent ?? "";

const rowStatusMark = (container: HTMLElement) =>
  botRow(container, "Sivi").querySelector<HTMLElement>("[data-row-status]");

const rowStatusLabel = (container: HTMLElement) =>
  rowStatusMark(container)?.querySelector<HTMLElement>("[aria-label]")?.getAttribute("aria-label");

describe("AgentList needs-you status", () => {
  test("says the bot needs you when one worker waits on an approval", async () => {
    const container = await renderCrew(WAITING, RUNNING);
    expect(rowStatusMark(container)?.getAttribute("data-row-status")).toBe("attention");
    expect(rowStatusLabel(container)).toBe("Needs you");
    expect(rowText(container)).not.toContain("Working");
  });

  test("counts every worker that waits on an approval", async () => {
    const container = await renderCrew(WAITING, WAITING);
    expect(rowStatusMark(container)?.getAttribute("data-row-status")).toBe("attention");
    expect(rowStatusLabel(container)).toBe("Needs you · 2");
  });

  test("goes back to working once the workers are approved", async () => {
    const container = await renderCrew(RUNNING, RUNNING);
    expect(rowStatusMark(container)?.getAttribute("data-row-status")).toBe("busy");
    expect(rowStatusLabel(container)).toBe("Working · 2");
  });
});
