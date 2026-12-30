import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { useOpenerReturnFocus } from "../../../src/lib/openerReturnFocus.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type AgentListModule = typeof import("../../../src/components/shell/AgentList.tsx");
type MenuModule = typeof import("../../../src/components/agents/AgentActionsMenu.tsx");
type ProfileModule = typeof import("../../../src/components/agents/AgentProfileDialog.tsx");
type SeedModule = typeof import("../../support/staleDialogFocus.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const TOOLTIP = "[data-tooltip-popup]";

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
const noop = () => undefined;

let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let motion: typeof import("motion/react");
let agentList: AgentListModule;
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let menu: MenuModule;
let profile: ProfileModule;
let seed: SeedModule["seedStaleDialogFocus"];
let roots: Array<Root> = [];

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      loadAgentDetail: () => Promise.resolve(),
      searchMemories: () => Promise.resolve(),
      loadThreadDetail: () => Promise.resolve(),
      deleteAgent: () => Promise.resolve(),
      updateAgent: () => Promise.resolve(),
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
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
  menu = await import("../../../src/components/agents/AgentActionsMenu.tsx");
  profile = await import("../../../src/components/agents/AgentProfileDialog.tsx");
  ({ seedStaleDialogFocus: seed } = await import("../../support/staleDialogFocus.tsx"));
});

afterEach(async () => {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots = [];
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  roots.push(root);
  await act(async () =>
    root.render(<threadFilter.ThreadFilterProvider>{node}</threadFilter.ThreadFilterProvider>),
  );
  await settle();
  return root;
};

const renderWithStaleFocus = async (node: ReactNode) => {
  state = { ...createInitialWorkspaceState(), loading: false, agents: [SIVI] };
  await mount(
    <button type="button" aria-label="New agent">
      +
    </button>,
  );
  const decoy = document.querySelector<HTMLElement>('[aria-label="New agent"]');
  if (decoy === null) throw new Error("Expected the decoy button");
  await mount(node);
  const seeder = await mount(null);
  await seed(seeder, decoy);
  expect(document.activeElement).toBe(document.body);
};

const chooseProfile = async () => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.startsWith("Profile"),
  );
  if (item === undefined) throw new Error("The bot menu has no Profile item");
  await act(async () => item.click());
  await settle();
  expect(item.isConnected).toBe(false);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
};

const pressEscape = async () => {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
};

function BotHeader({ agent }: { readonly agent: Agent }) {
  const [open, setOpen] = useState(false);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();

  return (
    <>
      <menu.AgentHeaderMenu
        agent={agent}
        primaryThread={makeThread("t-sivi")}
        handlers={{
          onOpenProfile: (opener) => {
            rememberOpener(opener);
            setOpen(true);
          },
          onRequestRemove: noop,
          onOpenWorkers: noop,
          onToggleHidden: noop,
        }}
      />
      <profile.AgentProfileDialog
        agent={agent}
        open={open}
        onOpenChange={setOpen}
        returnFocus={returnFocus}
      />
    </>
  );
}

describe("bot profile focus return", () => {
  test("Esc returns focus to the header ⋯ trigger once its Profile item has unmounted", async () => {
    await renderWithStaleFocus(<BotHeader agent={SIVI} />);
    const trigger = document.querySelector<HTMLElement>('[aria-label="Sivi options"]');
    if (trigger === null) throw new Error("Expected the header menu trigger");

    await act(async () => trigger.click());
    await settle();
    await chooseProfile();
    await pressEscape();

    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector(TOOLTIP)).toBeNull();
  });

  test("Esc returns focus to the sidebar bot row its context menu opened on", async () => {
    await renderWithStaleFocus(
      <agentList.AgentList filterProjectId={null} onFilterChange={noop} onCreateAgent={noop} />,
    );
    const row = [...document.querySelectorAll<HTMLElement>("li > button")].find((button) =>
      button.textContent?.startsWith("Sivi"),
    );
    if (row === undefined) throw new Error("Expected the Sivi sidebar row");

    await act(async () => {
      row.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
    });
    await settle();
    await chooseProfile();
    await pressEscape();

    expect(document.activeElement).toBe(row);
  });

  test("keeps Global Scuttle Context and Memories out of the bot profile", async () => {
    await renderWithStaleFocus(<BotHeader agent={SIVI} />);
    const trigger = document.querySelector<HTMLElement>('[aria-label="Sivi options"]');
    if (trigger === null) throw new Error("Expected the header menu trigger");

    await act(async () => trigger.click());
    await settle();
    await chooseProfile();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).not.toContain("Global Scuttle Context");
    expect(dialog?.textContent).not.toContain("Memories");
    expect(dialog?.querySelector("textarea")).toBeNull();
  });
});
