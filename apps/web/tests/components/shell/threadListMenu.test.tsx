import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import { MotionGlobalConfig } from "motion/react";
import { act, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";
import { localAgentRows, localThreadRows } from "./fleetMock.ts";

type ThreadListModule = typeof import("../../../src/components/shell/ThreadList.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../../../src/lib/useFleetThreads.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const PROJECT = ProjectId.make("proj-1");
const noop = () => undefined;

let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let threadList: ThreadListModule;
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
      settleThread: () => Promise.resolve(),
      organizeThread: () => Promise.resolve(),
      renameThread: () => Promise.resolve(),
      deleteThread: () => Promise.resolve(),
      interruptTurn: () => Promise.resolve(),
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
  MotionGlobalConfig.skipAnimations = true;
  client = await import("react-dom/client");
  threadList = await import("../../../src/components/shell/ThreadList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(FLEET_THREADS, () => originals.fleetThreads);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Harness({ filterProjectId = null }: { readonly filterProjectId?: ProjectId | null }) {
  const scrollRef = useRef<HTMLElement | null>(null);
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <threadList.ThreadList
      filterProjectId={filterProjectId}
      onFilterChange={noop}
      onNewThread={noop}
      onSettled={noop}
      scrollRef={scrollRef}
      newThreadRef={newThreadRef}
    />
  );
}

const renderThreads = async (workspace: Partial<WorkspaceState>) => {
  state = { ...createInitialWorkspaceState(), loading: false, ...workspace };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  return host;
};

describe("Threads project groups", () => {
  test("renders threads inside their project group folder when projects exist", async () => {
    const host = await renderThreads({
      projects: [
        {
          id: PROJECT,
          name: "tidewater",
          path: "/repo/tidewater",
          defaultBranch: "main",
          isGitRepo: true,
          isScratch: false,
          createdAt: "2026-12-04T10:00:00.000Z",
          updatedAt: "2026-12-04T10:00:00.000Z",
        },
      ],
      threads: [makeThread("idle", { projectId: PROJECT, title: "Stop double charges" })],
    });

    expect(host.textContent).toContain("tidewater");
    expect(host.textContent).toContain("Stop double charges");
  });

  test("collapses and expands a project group when clicked", async () => {
    const host = await renderThreads({
      projects: [
        {
          id: PROJECT,
          name: "tidewater",
          path: "/repo/tidewater",
          defaultBranch: "main",
          isGitRepo: true,
          isScratch: false,
          createdAt: "2026-12-04T10:00:00.000Z",
          updatedAt: "2026-12-04T10:00:00.000Z",
        },
      ],
      threads: [makeThread("idle", { projectId: PROJECT, title: "Stop double charges" })],
    });

    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("tidewater"),
    );
    expect(toggle).toBeDefined();
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll("[data-thread-row]")).toHaveLength(1);

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelectorAll("[data-thread-row]")).toHaveLength(0);

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll("[data-thread-row]")).toHaveLength(1);
  });

  test("hides empty project folders when a project filter excludes them", async () => {
    const host = await renderThreads({
      projects: [
        {
          id: PROJECT,
          name: "tidewater",
          path: "/repo/tidewater",
          defaultBranch: "main",
          isGitRepo: true,
          isScratch: false,
          createdAt: "2026-12-04T10:00:00.000Z",
          updatedAt: "2026-12-04T10:00:00.000Z",
        },
      ],
      threads: [],
    });

    expect(host.querySelectorAll("[data-thread-row]")).toHaveLength(0);
  });
});
