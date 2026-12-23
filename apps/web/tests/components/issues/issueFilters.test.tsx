import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { type IssueFilters, scopeOfPreset } from "../../../src/components/issues/issueFilters.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeAgent } from "../../support/workspaceFixtures.ts";

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const HARBOR = makeAgent("agent-harbor", "thread-harbor", { name: "Harbor" });
const QUILL = makeAgent("agent-quill", "thread-quill", { name: "Quill" });
const NO_FILTERS: IssueFilters = { scope: null, agentId: null, priority: null };

let isoLayoutEffect: object;
let client: typeof import("react-dom/client");
let menu: typeof import("../../../src/components/issues/IssueFilterMenu.tsx");
let chips: typeof import("../../../src/components/issues/IssueFilterChips.tsx");
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  menu = await import("../../../src/components/issues/IssueFilterMenu.tsx");
  chips = await import("../../../src/components/issues/IssueFilterChips.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (node: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));

  return host;
};

const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`);

const openMenu = async (filters: IssueFilters) => {
  const picked = { scope: mock(), agent: mock(), priority: mock() };
  await render(
    <menu.IssueFilterMenu
      filters={filters}
      agents={[HARBOR, QUILL]}
      onScopeChange={picked.scope}
      onAgentChange={picked.agent}
      onPriorityChange={picked.priority}
    />,
  );
  await act(async () => button("Filter issues")?.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

  return picked;
};

const rows = () => [...document.querySelectorAll<HTMLElement>("[role='menuitemradio']")];
const checkedRows = () =>
  rows()
    .filter((row) => row.getAttribute("aria-checked") === "true")
    .map((row) => row.textContent);
const pick = (label: string) =>
  act(async () =>
    rows()
      .find((row) => row.textContent === label)
      ?.click(),
  );

describe("IssueFilterMenu", () => {
  test("groups the choices under Scope, Agent and Priority", async () => {
    await openMenu(NO_FILTERS);

    const groups = [...document.querySelectorAll("[role='menu'] [role='group']")].map(
      (group) => document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent,
    );
    expect(groups.filter(Boolean)).toEqual(["Scope", "Agent", "Priority"]);
    expect(rows().map((row) => row.textContent)).toContain("All agents");
    expect(document.body.textContent).not.toContain("Head");
  });

  test("checks the open choices when nothing is filtered", async () => {
    await openMenu(NO_FILTERS);

    expect(checkedRows()).toEqual(["All agents", "Any priority"]);
  });

  test("checks the row of each active filter", async () => {
    await openMenu({ scope: "created_by_me", agentId: QUILL.id, priority: "high" });

    expect(checkedRows()).toEqual(["Created by me", "Quill", "High"]);
  });

  test("picking a row reports that filter alone", async () => {
    const picked = await openMenu(NO_FILTERS);

    await pick("Urgent");

    expect(picked.priority).toHaveBeenCalledWith("urgent");
    expect(picked.scope).not.toHaveBeenCalled();
    expect(picked.agent).not.toHaveBeenCalled();
  });

  test("All agents clears the agent filter", async () => {
    const picked = await openMenu({ ...NO_FILTERS, agentId: HARBOR.id });

    await pick("All agents");

    expect(picked.agent).toHaveBeenCalledWith(null);
  });
});

describe("IssueFilterChips", () => {
  const renderChips = async (filters: IssueFilters) => {
    const cleared = { scope: mock(), agent: mock(), priority: mock() };
    const host = await render(
      <chips.IssueFilterChips
        scope={filters.scope}
        agent={[HARBOR, QUILL].find((agent) => agent.id === filters.agentId)}
        priority={filters.priority}
        onClearScope={cleared.scope}
        onClearAgent={cleared.agent}
        onClearPriority={cleared.priority}
      />,
    );

    return { host, cleared };
  };

  test("takes no room when nothing is filtered", async () => {
    const { host } = await renderChips(NO_FILTERS);

    expect(host.childElementCount).toBe(0);
  });

  test("a chip clears only its own filter", async () => {
    const { cleared } = await renderChips({ ...NO_FILTERS, agentId: HARBOR.id, priority: "high" });

    await act(async () => button("Clear priority filter")?.click());

    expect(cleared.priority).toHaveBeenCalledTimes(1);
    expect(cleared.agent).not.toHaveBeenCalled();
    expect(button("Clear scope filter")).toBeNull();
  });

  test("Clear removes every filter", async () => {
    const { host, cleared } = await renderChips({
      scope: "assigned_to_me",
      agentId: HARBOR.id,
      priority: "low",
    });

    const clearAll = [...host.querySelectorAll("button")].find((b) => b.textContent === "Clear");
    await act(async () => clearAll?.click());

    expect(cleared.scope).toHaveBeenCalledTimes(1);
    expect(cleared.agent).toHaveBeenCalledTimes(1);
    expect(cleared.priority).toHaveBeenCalledTimes(1);
  });
});

describe("scopeOfPreset", () => {
  test("names the presets that live in the filter menu, not the header tabs", () => {
    expect(scopeOfPreset("assigned_to_me")).toBe("assigned_to_me");
    expect(scopeOfPreset("all")).toBeNull();
  });
});
