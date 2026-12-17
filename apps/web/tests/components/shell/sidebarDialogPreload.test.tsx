import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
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

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  threads: [makeThread("alpha", { title: "Alpha" })],
  agents: [makeAgent("sivi", "t-sivi", { name: "Sivi" })],
};

let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let dialogs: typeof import("../../../src/components/shell/lazyDialogs.ts");
let threadList: typeof import("../../../src/components/shell/ThreadList.tsx");
let agentList: typeof import("../../../src/components/shell/AgentList.tsx");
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
      deleteAgent: () => Promise.resolve(),
      interruptTurn: () => Promise.resolve(),
      loadDelegationLinks: () => Promise.resolve(),
      loadThreadDetail: () => Promise.resolve(),
      loadAgentDetail: () => Promise.resolve(),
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
  dialogs = await import("../../../src/components/shell/lazyDialogs.ts");
  threadList = await import("../../../src/components/shell/ThreadList.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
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

const countPreloads = (...components: ReadonlyArray<{ preload: () => Promise<void> }>) => {
  const counts = components.map(() => 0);
  const originalPreloads = components.map((component) => component.preload);
  components.forEach((component, index) => {
    component.preload = async () => {
      counts[index] = (counts[index] ?? 0) + 1;
    };
  });

  return {
    counts,
    restore: () =>
      components.forEach((component, index) => {
        const original = originalPreloads[index];
        if (original !== undefined) component.preload = original;
      }),
  };
};

const mountAndIdle = async (node: React.ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
};

function ThreadsHarness() {
  const scrollRef = useRef<HTMLElement | null>(null);
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <nav ref={scrollRef}>
      <threadList.ThreadList
        filterProjectId={null}
        onFilterChange={() => undefined}
        onNewThread={() => undefined}
        onSettled={() => undefined}
        scrollRef={scrollRef}
        newThreadRef={newThreadRef}
      />
    </nav>
  );
}

describe("sidebar dialog chunks", () => {
  test("the thread list loads its workers, move and promote dialogs once idle, before any menu opens", async () => {
    const spy = countPreloads(
      dialogs.LazyThreadWorkersModal,
      dialogs.LazyMoveEnvironmentDialog,
      dialogs.LazyPromoteThreadDialog,
    );
    try {
      await mountAndIdle(<ThreadsHarness />);

      expect(spy.counts).toEqual([1, 1, 1]);
    } finally {
      spy.restore();
    }
  });

  test("the bot list loads its workers dialog once idle, before any menu opens", async () => {
    const spy = countPreloads(dialogs.LazyAgentWorkersModal);
    try {
      await mountAndIdle(
        <agentList.AgentList
          filterProjectId={null}
          onFilterChange={() => undefined}
          onCreateAgent={() => undefined}
        />,
      );

      expect(spy.counts).toEqual([1]);
    } finally {
      spy.restore();
    }
  });
});
