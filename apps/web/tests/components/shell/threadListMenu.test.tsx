import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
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
  client = await import("react-dom/client");
  threadList = await import("../../../src/components/shell/ThreadList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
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

const openMenu = async (workspace: Partial<WorkspaceState>) => {
  state = { ...createInitialWorkspaceState(), loading: false, ...workspace };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Threads options"]');
  if (trigger === null) throw new Error("No Threads options trigger is on screen.");
  await act(async () => trigger.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const popup = document.querySelector<HTMLElement>('[role="menu"][aria-label="Threads options"]');
  if (popup === null) throw new Error("The Threads menu did not open.");
  return popup;
};

const separators = (popup: HTMLElement) => [
  ...popup.querySelectorAll<HTMLElement>('[role="separator"]'),
];

const menuText = (popup: HTMLElement) => popup.textContent ?? "";

describe("Threads section menu", () => {
  test("omits Only selected project when no project is selected", async () => {
    const popup = await openMenu({ selectedProjectId: null, threads: [makeThread("idle")] });

    expect(menuText(popup)).not.toContain("Only selected project");
    expect(menuText(popup)).toContain("Settle all idle threads");
  });

  test("omits Settle all idle threads and its separator when no idle threads exist", async () => {
    const popup = await openMenu({
      selectedProjectId: PROJECT,
      threads: [makeThread("waiting", { status: { kind: "error", message: "failed" } })],
    });

    expect(menuText(popup)).toContain("Only selected project");
    expect(menuText(popup)).not.toContain("Settle all idle threads");
    expect(separators(popup)).toHaveLength(1);
    expect(popup.lastElementChild?.getAttribute("role")).not.toBe("separator");
    expect(popup.lastElementChild?.textContent).toContain("Oldest");
  });

  test("shows only enabled items with clean separators when everything is available", async () => {
    const popup = await openMenu({
      selectedProjectId: PROJECT,
      threads: [makeThread("idle")],
    });

    expect(menuText(popup)).toContain("Only selected project");
    expect(menuText(popup)).toContain("Settle all idle threads");
    expect(separators(popup)).toHaveLength(2);
    expect(separators(popup).at(-1)?.nextElementSibling?.textContent).toBe(
      "Settle all idle threads",
    );
    expect(popup.querySelector('[aria-disabled="true"]')).toBeNull();
  });
});
