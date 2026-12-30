import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
const PRIMARY = makeThread("t-sivi", {
  costUsd: 1.25,
  lastUsage: { inputTokens: 19_000, outputTokens: 1_000, contextWindowTokens: 200_000 },
});
const getAgentTokens = mock(async () => ({
  totals: {
    processedTokens: 1_200_000,
    inputTokens: 200_000,
    outputTokens: 50_000,
    cacheReadTokens: 900_000,
    cacheWriteTokens: 50_000,
  },
  costUsd: 1.25,
  threads: [
    {
      threadId: PRIMARY.id,
      key: null,
      title: "Sivi",
      model: "model-a",
      processedTokens: 1_200_000,
      running: false,
    },
  ],
  models: [{ model: "model-a", processedTokens: 1_200_000 }],
}));
const noop = () => undefined;

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [SIVI],
  threads: [PRIMARY],
};
const read = new Set<string>();

const trackedState = new Proxy(state, {
  get: (target, key, receiver) => {
    if (typeof key === "string") read.add(key);

    return Reflect.get(target, key, receiver);
  },
});

let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let menu: typeof import("../../../src/components/agents/AgentActionsMenu.tsx");
let agentList: typeof import("../../../src/components/shell/AgentList.tsx");
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(trackedState),
    useWorkspaceActions: () => ({
      getAgentTokens,
      updateAgent: () => Promise.resolve(),
      loadAgentDetail: () => Promise.resolve(),
      deleteAgent: () => Promise.resolve(),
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
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  menu = await import("../../../src/components/agents/AgentActionsMenu.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  read.clear();
  getAgentTokens.mockClear();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const mount = async (node: React.ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(<threadFilter.ThreadFilterProvider>{node}</threadFilter.ThreadFilterProvider>),
  );
  await settle();

  return host;
};

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

describe("bot sidebar row menu", () => {
  const renderList = () =>
    mount(
      <agentList.AgentList filterProjectId={null} onFilterChange={noop} onCreateAgent={noop} />,
    );

  test("does not read the model or worker data while the menu is closed", async () => {
    await renderList();

    expect(read.has("providers")).toBe(false);
  });

  test("reads it once the menu opens and shows the worker count", async () => {
    const host = await renderList();
    const row = host.querySelector<HTMLElement>("[data-agent-row]");
    await act(async () => {
      row?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
    });
    await settle();

    expect(read.has("providers")).toBe(true);
    expect(menuItems().find((item) => item.textContent?.startsWith("Workers"))?.textContent).toBe(
      "Workers0",
    );
  });
});

describe("bot page options menu", () => {
  const renderHeader = () =>
    mount(
      <menu.AgentHeaderMenu
        agent={SIVI}
        primaryThread={PRIMARY}
        handlers={{
          onOpenProfile: noop,
          onRequestRemove: noop,
          onOpenWorkers: noop,
          onToggleHidden: noop,
        }}
      />,
    );

  test("does not request token usage while the menu is closed", async () => {
    await renderHeader();

    expect(read.has("providers")).toBe(false);
    expect(getAgentTokens).not.toHaveBeenCalled();
    expect(read.has("threads")).toBe(false);
  });

  test("shows the total in the Tokens item once the menu opens", async () => {
    await renderHeader();
    await act(async () =>
      document.querySelector<HTMLElement>('[aria-label="Sivi options"]')?.click(),
    );
    await settle();

    expect(menuItems().find((item) => item.textContent?.startsWith("Tokens"))?.textContent).toBe(
      "Tokens1.2M",
    );
  });

  test("opens the token breakdown from the Tokens item", async () => {
    await renderHeader();
    await act(async () =>
      document.querySelector<HTMLElement>('[aria-label="Sivi options"]')?.click(),
    );
    await settle();
    await act(async () =>
      menuItems()
        .find((item) => item.textContent?.startsWith("Tokens"))
        ?.click(),
    );
    await settle();

    const popup = document.querySelector('[aria-label="Agent token breakdown"]');
    expect(popup?.textContent).toContain("$1.25");
    expect(popup?.textContent).toContain("Tokens by type");
    expect(popup?.textContent).toContain("20k / 200k");
    expect(popup?.textContent).toContain("Model A");
    expect(popup?.querySelector('[title="1,200,000"]')).toBeTruthy();
  });
});
