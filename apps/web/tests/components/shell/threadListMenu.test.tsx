import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Project } from "@scuttle/contracts";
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
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <threadList.ThreadList
      filterProjectId={filterProjectId}
      onNewThread={noop}
      onSettled={noop}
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

const TIDEWATER: Project = {
  id: PROJECT,
  name: "tidewater",
  path: "/repo/tidewater",
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: "2026-12-04T10:00:00.000Z",
  updatedAt: "2026-12-04T10:00:00.000Z",
};

const DOUBLE_CHARGES = makeThread("idle", {
  projectId: PROJECT,
  projectName: "tidewater",
  title: "Stop double charges",
});

const sectionToggle = (host: HTMLElement) => {
  const toggle = host.querySelector<HTMLButtonElement>("h2 button[aria-expanded]");
  if (toggle === null) throw new Error("The Threads section has no toggle.");
  return toggle;
};

const rowCount = (host: HTMLElement) => host.querySelectorAll("[data-thread-row]").length;

describe("Threads section", () => {
  test("lists threads flat, with the project's name on the row", async () => {
    const host = await renderThreads({ projects: [TIDEWATER], threads: [DOUBLE_CHARGES] });

    expect(rowCount(host)).toBe(1);
    expect(host.querySelector("[data-thread-row]")?.getAttribute("title")).toBe("tidewater");
    expect(host.querySelectorAll("button[aria-expanded]")).toHaveLength(1);
  });

  test("collapses and expands, and stays collapsed after a reload", async () => {
    const host = await renderThreads({ projects: [TIDEWATER], threads: [DOUBLE_CHARGES] });
    expect(sectionToggle(host).getAttribute("aria-expanded")).toBe("true");

    await act(async () => sectionToggle(host).click());
    expect(sectionToggle(host).getAttribute("aria-expanded")).toBe("false");
    expect(rowCount(host)).toBe(0);

    await act(async () => root?.unmount());
    const reloaded = await renderThreads({ projects: [TIDEWATER], threads: [DOUBLE_CHARGES] });
    expect(sectionToggle(reloaded).getAttribute("aria-expanded")).toBe("false");

    await act(async () => sectionToggle(reloaded).click());
    expect(rowCount(reloaded)).toBe(1);
  });
});
