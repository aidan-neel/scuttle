import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { act, useLayoutEffect, useRef, useSyncExternalStore } from "react";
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
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);

const ALPHA = makeThread("alpha", { title: "Alpha", updatedAt: "2026-12-05T03:00:00.000Z" });
const BETA = makeThread("beta", { title: "Beta", updatedAt: "2026-12-05T02:00:00.000Z" });
const GAMMA = makeThread("gamma", { title: "Gamma", updatedAt: "2026-12-05T01:00:00.000Z" });

const listeners = new Set<() => void>();
let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let threadList: ThreadListModule;
let root: Root | null = null;

const settleThread = async (threadId: string) => {
  state = {
    ...state,
    threads: state.threads.map((thread) =>
      thread.id === threadId ? { ...thread, settledAt: thread.updatedAt } : thread,
    ),
  };
  for (const listener of listeners) listener();
  return state.threads.find((thread) => thread.id === threadId);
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
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => selector(state),
      ),
    useWorkspaceActions: () => ({
      settleThread,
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
  listeners.clear();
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

function Harness() {
  const scrollRef = useRef<HTMLElement | null>(null);
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <nav ref={scrollRef}>
      <button ref={newThreadRef} type="button" aria-label="Sidebar new thread" />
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

const renderList = async (threads: ReadonlyArray<Thread>) => {
  state = { ...createInitialWorkspaceState(), loading: false, threads: [...threads] };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
};

const settleFromKeyboard = async (title: string) => {
  const settle = document.querySelector<HTMLButtonElement>(`button[aria-label="Settle ${title}"]`);
  if (settle === null) throw new Error(`No Settle ${title} button is on screen.`);
  settle.focus();
  await act(async () => settle.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};

const settleFromRowMenu = async (title: string) => {
  const trigger = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${title} options"]`,
  );
  if (trigger === null) throw new Error(`No ${title} options button is on screen.`);
  trigger.focus();
  await act(async () => trigger.click());
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === "Settle thread",
  );
  if (item === undefined) throw new Error(`The ${title} options menu has no Settle thread.`);
  item.focus();
  await act(async () => item.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
};

describe("Settle a thread from the sidebar", () => {
  test("moves focus to the next thread row once the settled row is gone", async () => {
    await renderList([ALPHA, BETA, GAMMA]);
    await settleFromKeyboard("Beta");

    expect(document.querySelector('[aria-label="Beta"]') === null).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Gamma");
  });

  test("moves focus to the previous thread row when the last row is settled", async () => {
    await renderList([ALPHA, BETA, GAMMA]);
    await settleFromKeyboard("Gamma");

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Beta");
  });

  test("moves focus to the sidebar's New thread when the only thread is settled", async () => {
    await renderList([ALPHA]);
    await settleFromKeyboard("Alpha");

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Sidebar new thread");
  });

  test("Settle from a row's options menu moves focus to the next thread row", async () => {
    await renderList([ALPHA, BETA, GAMMA]);
    await settleFromRowMenu("Beta");

    expect(document.querySelector('[aria-label="Beta"]') === null).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Gamma");
  });

  test("Settle from the last row's options menu moves focus to the previous row", async () => {
    await renderList([ALPHA, BETA, GAMMA]);
    await settleFromRowMenu("Gamma");

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Beta");
  });
});
