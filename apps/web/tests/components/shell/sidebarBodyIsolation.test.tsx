import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { motionValue } from "motion/react";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type SidebarModule = typeof import("../../../src/components/shell/Sidebar.tsx");

const resolve = (path: string) => Bun.resolveSync(path, import.meta.dir);
const ROUTER = resolve("@tanstack/react-router");
const WORKSPACE = resolve("../../../src/lib/workspace.tsx");
const THREAD_LIST = resolve("../../../src/components/shell/ThreadList.tsx");
const PROJECT_LIST = resolve("../../../src/components/shell/ProjectList.tsx");
const AGENT_LIST = resolve("../../../src/components/shell/AgentList.tsx");
const ACCOUNT = resolve("../../../src/components/account/SidebarAccount.tsx");
const SETTLED = resolve("../../../src/components/shell/SettledButton.tsx");
const SETTLE_TOAST = resolve("../../../src/components/shell/SettleToast.tsx");
const SKILLS = resolve("../../../src/components/shell/SkillsOptInCard.tsx");
const UPDATE_BADGE = resolve("../../../src/components/shell/SidebarUpdateBadge.tsx");
const SETTINGS_NAV = resolve("../../../src/components/shell/settingsNavigation.ts");
const LAZY_DIALOGS = resolve("../../../src/components/shell/lazyDialogs.ts");
const PRELOAD = resolve("../../../src/components/ui/preloadableLazy.ts");
const TOOLTIP = resolve("../../../src/components/ui/Tooltip.tsx");
const THREAD_FILTER = resolve("../../../src/components/shell/threadFilter.tsx");
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  resolve("@base-ui/react/tooltip"),
);

const noop = () => undefined;
const counts = { threads: 0, agents: 0 };
let originals: Record<string, object> = {};
let client: ClientModule;
let sidebar: SidebarModule;
let root: Root | null = null;

const stubs: Record<string, () => object> = {
  [ROUTER]: () => ({
    Link: ({ children }: { readonly children?: ReactNode }) => <a href="/">{children}</a>,
    useRouterState: <T,>({ select }: { select: (s: object) => T }) =>
      select({ location: { pathname: "/" } }),
  }),
  [WORKSPACE]: () => ({
    useWorkspaceSelector: <T,>(select: (s: object) => T) => select(createInitialWorkspaceState()),
    useWorkspaceActions: () => ({}),
  }),
  [THREAD_LIST]: () => ({
    ThreadList: () => {
      counts.threads += 1;
      return <div data-thread-list="" />;
    },
  }),
  [PROJECT_LIST]: () => ({ ProjectList: () => null }),
  [AGENT_LIST]: () => ({
    AgentList: () => {
      counts.agents += 1;
      return <div data-agent-list="" />;
    },
  }),
  [ACCOUNT]: () => ({ SidebarAccount: () => null }),
  [SETTLED]: () => ({ SettledSection: () => null }),
  [SETTLE_TOAST]: () => ({ SettleToast: () => null }),
  [SKILLS]: () => ({ SkillsOptInPrompt: () => null }),
  [UPDATE_BADGE]: () => ({ SidebarUpdateBadge: () => null }),
  [SETTINGS_NAV]: () => ({ useLeaveSettings: () => noop }),
  [LAZY_DIALOGS]: () => ({ LazyCreateAgentDialog: () => null }),
  [PRELOAD]: () => ({
    ...originals[PRELOAD],
    preloadWhenIdle: () => noop,
  }),
  [TOOLTIP]: () => ({
    Tooltip: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
  }),
  [THREAD_FILTER]: () => ({
    ThreadFilterProvider: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
    useThreadFilter: () => ({ projectId: null, setProjectId: noop }),
  }),
  [ISO_LAYOUT_EFFECT]: () => ({ useIsoLayoutEffect: useLayoutEffect }),
};

beforeAll(async () => {
  for (const path of Object.keys(stubs)) originals[path] = { ...(await import(path)) };
  for (const [path, stub] of Object.entries(stubs)) await mock.module(path, stub);
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  sidebar = await import("../../../src/components/shell/Sidebar.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  counts.threads = 0;
  counts.agents = 0;
});

afterAll(async () => {
  for (const [path, original] of Object.entries(originals)) {
    await mock.module(path, () => original);
  }
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const sidebarOf = (open: boolean) => (
  <sidebar.Sidebar
    open={open}
    contentWidth={motionValue(240)}
    collapseProgress={motionValue(open ? 0 : 1)}
    isSettings={false}
    showLogo={false}
    settingsSection="general"
    onCollapse={noop}
    onNewThread={noop}
    onSearch={noop}
  />
);

const renderSidebar = async (open: boolean) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(sidebarOf(open)));
  return host;
};

const setOpen = async (open: boolean) => {
  await act(async () => root?.render(sidebarOf(open)));
};

describe("sidebar body isolation", () => {
  test("keeps the thread list mounted and unrendered when the rail collapses", async () => {
    const host = await renderSidebar(true);
    const list = host.querySelector("[data-thread-list]");
    expect(list).not.toBeNull();
    const before = { ...counts };

    await setOpen(false);

    expect(host.querySelector("[data-thread-list]")).toBe(list);
    expect(counts).toEqual(before);
  });
});
