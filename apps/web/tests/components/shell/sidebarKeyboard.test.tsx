import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect, useSyncExternalStore } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";
import { localAgentRows, localThreadRows } from "./fleetMock.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../../../src/lib/useFleetThreads.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);

const OPEN = makeThread("open", { title: "Open", updatedAt: "2026-12-05T04:00:00.000Z" });
const settled = (id: string, title: string, updatedAt: string) =>
  makeThread(id, { title, updatedAt, settledAt: updatedAt });
const ALPHA = settled("alpha", "Alpha", "2026-12-05T03:00:00.000Z");
const BETA = settled("beta", "Beta", "2026-12-05T02:00:00.000Z");
const GAMMA = settled("gamma", "Gamma", "2026-12-05T01:00:00.000Z");

const listeners = new Set<() => void>();
let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; fleetThreads: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let sidebar: typeof import("../../../src/components/shell/Sidebar.tsx");
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let motion: typeof import("motion/react");
let root: Root | null = null;

const settleThread = async (threadId: string, isSettled: boolean) => {
  state = {
    ...state,
    threads: state.threads.map((thread): Thread => {
      if (thread.id !== threadId) return thread;
      const { settledAt: _settledAt, ...rest } = thread;
      return isSettled ? { ...rest, settledAt: rest.updatedAt } : rest;
    }),
  };
  for (const listener of listeners) listener();
  return state.threads.find((thread) => thread.id === threadId);
};

function FakeLink({
  to,
  params: _params,
  search: _search,
  children,
  ...rest
}: {
  readonly to: string;
  readonly params?: unknown;
  readonly search?: unknown;
  readonly children?: ReactNode;
}) {
  return (
    <a href={to} {...rest}>
      {children}
    </a>
  );
}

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
      loadAgentDetail: () => Promise.resolve(),
      deleteAgent: () => Promise.resolve(),
      updateAgent: () => Promise.resolve(),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    Link: FakeLink,
    useNavigate: () => () => Promise.resolve(),
    useRouter: () => ({ history: { push: () => undefined } }),
    useRouterState: <T,>({ select }: { select: (s: { location: { pathname: string } }) => T }) =>
      select({ location: { pathname: "/" } }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  sidebar = await import("../../../src/components/shell/Sidebar.tsx");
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
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderSidebar = async (threads: ReadonlyArray<Thread>, showLogo = true) => {
  state = { ...createInitialWorkspaceState(), loading: false, threads: [...threads] };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(
      <threadFilter.ThreadFilterProvider>
        <sidebar.Sidebar
          open
          contentWidth={motion.motionValue(280)}
          collapseProgress={motion.motionValue(0)}
          isSettings={false}
          showLogo={showLogo}
          settingsSection="general"
          onCollapse={() => undefined}
          onNewThread={() => undefined}
          onSearch={() => undefined}
        />
      </threadFilter.ThreadFilterProvider>,
    ),
  );

  return host;
};

const byLabel = (label: string) => {
  const element = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (element === null) throw new Error(`Nothing labelled "${label}" is on screen.`);

  return element;
};

const settledToggle = () => {
  const toggle = [...document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find(
    (button) => button.textContent?.startsWith("Settled"),
  );
  if (toggle === undefined) throw new Error("The Settled toggle is not on screen.");

  return toggle;
};

const expandSettled = async () => {
  await act(async () => settledToggle().click());
};

const settledRow = (title: string) => {
  const row = [...document.querySelectorAll<HTMLButtonElement>("[data-settled-row]")].find(
    (button) => button.textContent === title,
  );
  if (row === undefined) throw new Error(`No settled row "${title}" is on screen.`);

  return row;
};

const unsettleFromKeyboard = async (title: string) => {
  const unsettle = byLabel(`Unsettle ${title}`);
  unsettle.focus();
  await act(async () => unsettle.click());
  await act(async () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
};

describe("Sidebar destinations from the keyboard", () => {
  test("the four destinations and Settings are in the WebKit Tab order", async () => {
    const host = await renderSidebar([OPEN]);
    const destinations = [
      ["Home", "/"],
      ["Work", "/work"],
      ["Agents", "/agents"],
      ["Reviews", "/reviews"],
    ] as const;

    for (const [label, href] of destinations) {
      expect(byLabel(label).getAttribute("href")).toBe(href);
    }
    for (const label of [...destinations.map(([name]) => name), "Settings"]) {
      expect(byLabel(label).getAttribute("tabindex")).toBe("0");
    }
    for (const moved of ["Automations", "Issues", "Pull requests", "Skills"]) {
      expect(host.querySelector(`a[aria-label="${moved}"]`)).toBeNull();
    }
  });

  test("the Scuttle logo link is in the WebKit Tab order", async () => {
    const host = await renderSidebar([OPEN]);
    const logo = host.querySelector(".desktop-drag a");

    expect(logo?.getAttribute("tabindex")).toBe("0");
  });
});

describe("Sidebar top row", () => {
  const topRow = (host: HTMLElement) => {
    const row = host.querySelector<HTMLElement>(".desktop-drag");
    if (row === null) throw new Error("The sidebar top row is not on screen.");

    return row;
  };

  test("keeps the Scuttle logo first in the row on Windows and in a browser", async () => {
    const host = await renderSidebar([OPEN]);

    expect(topRow(host).firstElementChild?.tagName).toBe("A");
  });

  test("leaves the logo slot to the macOS traffic lights and keeps the sidebar actions", async () => {
    const host = await renderSidebar([OPEN], false);
    const row = topRow(host);

    expect(row.querySelector("a")).toBeNull();
    expect(row.className).toContain("pl-[max(0.5rem,calc(var(--desktop-mac-left-inset)-0.5rem))]");
    expect(row.querySelector('[aria-label="Collapse sidebar"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="New thread"]')).not.toBeNull();
    expect(host.querySelector('[aria-label^="Search"]')).not.toBeNull();
  });
});

describe("Settled list from the keyboard", () => {
  test("the Settled toggle and every settled row are in the WebKit Tab order", async () => {
    await renderSidebar([OPEN, ALPHA, BETA]);
    expect(settledToggle().getAttribute("tabindex")).toBe("0");

    await expandSettled();

    for (const title of ["Alpha", "Beta"]) {
      expect(settledRow(title).getAttribute("tabindex")).toBe("0");
    }
  });

  test("Unsettle moves focus to the next settled row", async () => {
    await renderSidebar([OPEN, ALPHA, BETA, GAMMA]);
    await expandSettled();
    await unsettleFromKeyboard("Beta");

    expect(document.querySelector('[aria-label="Unsettle Beta"]')).toBeNull();
    expect(document.activeElement).toBe(settledRow("Gamma"));
  });

  test("Unsettle on the last settled row moves focus to the previous one", async () => {
    await renderSidebar([OPEN, ALPHA, BETA]);
    await expandSettled();
    await unsettleFromKeyboard("Beta");

    expect(document.activeElement).toBe(settledRow("Alpha"));
  });

  test("Unsettle on the only settled thread moves focus to its restored thread row", async () => {
    await renderSidebar([OPEN, ALPHA]);
    await expandSettled();
    await unsettleFromKeyboard("Alpha");

    expect(document.activeElement?.getAttribute("data-thread-row")).toBe("alpha");
  });
});
