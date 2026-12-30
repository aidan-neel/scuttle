import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeProject } from "../../support/pullRequestFixtures.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
const noop = () => undefined;

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [SIVI],
  projects: [makeProject("proj-1", "repo")],
};
let originals: { workspace: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let menu: typeof import("../../../src/components/agents/AgentActionsMenu.tsx");
let threadFilter: typeof import("../../../src/components/shell/threadFilter.tsx");
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({ updateAgent: () => Promise.resolve() }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  threadFilter = await import("../../../src/components/shell/threadFilter.tsx");
  menu = await import("../../../src/components/agents/AgentActionsMenu.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

function FilterProbe() {
  const { projectId } = threadFilter.useThreadFilter();

  return <output aria-label="Thread filter">{projectId ?? "none"}</output>;
}

const renderBotHeader = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(
      <threadFilter.ThreadFilterProvider>
        <menu.AgentHeaderMenu
          agent={SIVI}
          primaryThread={makeThread("t-sivi")}
          handlers={{
            onOpenProfile: noop,
            onRequestRemove: noop,
            onOpenWorkers: noop,
            onToggleHidden: noop,
          }}
        />
        <FilterProbe />
      </threadFilter.ThreadFilterProvider>,
    ),
  );
  await settle();
};

const openOptions = async () => {
  const trigger = document.querySelector<HTMLElement>('[aria-label="Sivi options"]');
  if (trigger === null) throw new Error("The Sivi options button is not on screen.");
  await act(async () => trigger.click());
  await settle();
};

const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === label,
  );

const filterValue = () =>
  document.querySelector('[aria-label="Thread filter"]')?.textContent ?? null;

describe("bot page options menu", () => {
  test("Show only this project limits the sidebar threads to the bot's project", async () => {
    await renderBotHeader();
    await openOptions();
    const filter = menuItem("Show only this project");
    if (filter === undefined)
      throw new Error("The bot options menu has no Show only this project.");

    await act(async () => filter.click());
    await settle();

    expect(filterValue()).toBe("proj-1");
  });

  test("Show all projects shows every thread again", async () => {
    await renderBotHeader();
    await openOptions();
    await act(async () => menuItem("Show only this project")?.click());
    await settle();
    await openOptions();
    const clear = menuItem("Show all projects");
    if (clear === undefined) throw new Error("The filtered bot's menu has no Show all projects.");

    await act(async () => clear.click());
    await settle();

    expect(filterValue()).toBe("none");
  });
});
