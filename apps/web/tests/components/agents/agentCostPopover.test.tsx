import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type PopoverModule = typeof import("../../../src/components/agents/AgentCostPopover.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);

const LEAD = makeThread("lead", { title: "Moss", costUsd: 3 });
const WORKER = makeThread("worker", { title: "Backfill the ledger", costUsd: 1 });
const DELEGATION = makeDelegation("d-1", {
  parentThreadId: LEAD.id,
  childThreadId: WORKER.id,
  title: "Backfill the ledger",
});

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  threads: [LEAD, WORKER],
};
const navigations: Array<unknown> = [];
const onOpenChange = mock();
let originals: { workspace: object; router: object };
let client: ClientModule;
let popover: PopoverModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
  };
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => async (options: unknown) => {
      navigations.push(options);
    },
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  popover = await import("../../../src/components/agents/AgentCostPopover.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  navigations.length = 0;
  onOpenChange.mockClear();
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const open = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <popover.AgentCostPopover
        primaryThread={LEAD}
        delegations={[DELEGATION]}
        anchor={createRef<HTMLElement>()}
        open
        onOpenChange={onOpenChange}
      />,
    );
  });
  const popup = document.querySelector<HTMLElement>('[aria-label="Agent cost breakdown"]');
  if (popup === null) throw new Error("The cost popover did not open");
  return popup;
};

describe("AgentCostPopover", () => {
  test("totals the crew and gives each thread its share", async () => {
    const popup = await open();

    expect(popup.textContent).toContain("$4.00");
    expect(popup.textContent).toContain("Estimated for 2 threads");
    expect(
      [...popup.querySelectorAll<HTMLElement>("[data-cost-share]")].map((bar) => bar.style.width),
    ).toEqual(["75%", "25%"]);
  });

  test("names each model for people in the models view", async () => {
    const popup = await open();
    const models = [...popup.querySelectorAll<HTMLElement>('[role="radio"]')].find(
      (radio) => radio.textContent === "Models",
    );
    await act(async () => models?.click());

    expect(popup.querySelectorAll("li")).toHaveLength(1);
    expect(popup.querySelector("li")?.textContent).not.toContain(LEAD.modelSelection.model);
  });

  test("closes and opens the thread whose row is clicked", async () => {
    const popup = await open();
    const row = [...popup.querySelectorAll<HTMLElement>("li button")].find((button) =>
      button.textContent?.includes("Backfill the ledger"),
    );
    await act(async () => row?.click());

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(navigations).toEqual([
      { to: "/threads/$threadId", params: { threadId: ThreadId.make("worker") } },
    ]);
  });
});
