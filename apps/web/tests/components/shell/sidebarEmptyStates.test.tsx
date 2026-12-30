import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";
import { localAgentRows, localThreadRows } from "./fleetMock.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../../../src/lib/useFleetThreads.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);

let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let threadList: typeof import("../../../src/components/shell/ThreadList.tsx");
let agentList: typeof import("../../../src/components/shell/AgentList.tsx");
let root: Root | null = null;
const onNewThread = mock(() => {});
const onCreateAgent = mock(() => {});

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
      loadDelegationLinks: () => Promise.resolve(),
      loadThreadDetail: () => Promise.resolve(),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => () => Promise.resolve(),
    useRouterState: <T,>({ select }: { select: (s: { location: { pathname: string } }) => T }) =>
      select({ location: { pathname: "/" } }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  threadList = await import("../../../src/components/shell/ThreadList.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  onNewThread.mockClear();
  onCreateAgent.mockClear();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(FLEET_THREADS, () => originals.fleetThreads);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Lists({ filterProjectId }: { readonly filterProjectId: ProjectId | null }) {
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <nav>
      <agentList.AgentList filterProjectId={filterProjectId} onCreateAgent={onCreateAgent} />
      <threadList.ThreadList
        filterProjectId={filterProjectId}
        onNewThread={onNewThread}
        onSettled={() => undefined}
        newThreadRef={newThreadRef}
      />
    </nav>
  );
}

const render = async (
  workspace: Partial<WorkspaceState>,
  filterProjectId: ProjectId | null = null,
) => {
  state = { ...createInitialWorkspaceState(), loading: false, ...workspace };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Lists filterProjectId={filterProjectId} />));
  return host;
};

const section = (host: HTMLElement, headingId: string) => {
  const found = host.querySelector<HTMLElement>(`section[aria-labelledby="${headingId}"]`);
  if (found === null) throw new Error(`No section labelled by ${headingId}`);
  return found;
};

const emptyState = (scope: HTMLElement) =>
  scope.querySelector<HTMLButtonElement>("button[data-sidebar-empty]");

const settled = (thread: Thread): Thread => ({ ...thread, settledAt: thread.updatedAt });

describe("sidebar empty states", () => {
  test("shows visible section headings for Threads and Agents", async () => {
    const host = await render({});
    for (const [id, title] of [
      ["threads-heading", "Threads"],
      ["agents-heading", "Agents"],
    ] as const) {
      const scope = section(host, id);
      expect(scope.hidden).toBe(false);
      expect(scope.querySelector("h2")?.classList.contains("sr-only")).toBe(false);
      expect(scope.querySelector("h2")?.textContent).toBe(title);
    }
  });

  test("hides active thread rows once the last thread settles", async () => {
    const host = await render({ threads: [settled(makeThread("done"))] });
    const threads = section(host, "threads-heading");
    expect(threads.querySelectorAll("[data-thread-row]")).toHaveLength(0);
  });

  test("offers to create a bot when there are no bots", async () => {
    const host = await render({});
    const empty = emptyState(section(host, "agents-heading"));
    expect(empty?.textContent).toContain("Create an agent");
    await act(async () => empty?.click());
    expect(onCreateAgent).toHaveBeenCalledTimes(1);
  });

  test("drops the empty states once threads and bots exist", async () => {
    const host = await render({
      threads: [makeThread("mine", { title: "Mine" })],
      agents: [makeAgent("sivi", "t-sivi", { name: "Sivi" })],
    });
    expect(emptyState(host)).toBeNull();
    expect(section(host, "threads-heading").textContent).toContain("Mine");
    expect(section(host, "agents-heading").textContent).toContain("Sivi");
  });

  test("keeps the plain filtered copy when a project filter hides every thread", async () => {
    const host = await render(
      { threads: [makeThread("a", { projectId: ProjectId.make("proj-1") })] },
      ProjectId.make("proj-2"),
    );
    const threads = section(host, "threads-heading");
    expect(emptyState(threads)).toBeNull();
    expect(threads.textContent).toContain("No active threads in this project.");
  });

  test("a project filter hides other projects' agents and keeps orchestrators", async () => {
    const here = ProjectId.make("proj-1");
    const elsewhere = ProjectId.make("proj-2");
    const agents = [
      makeAgent("sivi", "t-sivi", { name: "Sivi", projectId: here }),
      makeAgent("moss", "t-moss", { name: "Moss", projectId: elsewhere }),
      makeAgent("boss", "t-boss", { name: "Boss", projectId: elsewhere, kind: "orchestrator" }),
    ];
    const listed = section(await render({ agents }, here), "agents-heading").textContent;
    expect(listed).toContain("Sivi");
    expect(listed).toContain("Boss");
    expect(listed).not.toContain("Moss");
  });

  test("says so when a project has no agents", async () => {
    const agents = [makeAgent("sivi", "t-sivi", { projectId: ProjectId.make("proj-1") })];
    const scope = section(await render({ agents }, ProjectId.make("proj-2")), "agents-heading");
    expect(emptyState(scope)).toBeNull();
    expect(scope.textContent).toContain("No agents in this project.");
  });

  test("shows no empty state while the workspace is still loading", async () => {
    const host = await render({ loading: true });
    expect(emptyState(host)).toBeNull();
  });
});
