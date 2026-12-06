import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PullRequestGroup } from "../../../src/components/pulls/pullRequestGroups.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type ListModule = typeof import("../../../src/components/pulls/PullRequestList.tsx");

let client: ClientModule;
let router: RouterModule;
let list: ListModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  router = await import("@tanstack/react-router");
  list = await import("../../../src/components/pulls/PullRequestList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const GROUPS: ReadonlyArray<PullRequestGroup> = [
  { id: "ready", label: "Ready to merge", entries: [makeEntry(640), makeEntry(641)] },
  { id: "review", label: "Waiting on review", entries: [makeEntry(9047)] },
];

const render = async (selectedKey: string | null = null) => {
  const { PullRequestList } = list;
  const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
    router;
  const rootRoute = createRootRoute();
  const pullsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pulls",
    component: () => <PullRequestList groups={GROUPS} selectedKey={selectedKey} watches={[]} />,
  });
  const app = createRouter({
    routeTree: rootRoute.addChildren([pullsRoute]),
    history: createMemoryHistory({ initialEntries: ["/pulls"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await app.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={app} />);
  });

  return [...host.querySelectorAll<HTMLAnchorElement>("a[data-pull-row]")];
};

const press = async (target: Element, key: string) => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

const tabStops = (rows: ReadonlyArray<HTMLElement>) =>
  rows.filter((row) => row.getAttribute("tabindex") === "0");

describe("PullRequestList keyboard access", () => {
  test("puts every group header toggle in the WebKit Tab order", async () => {
    await render();
    const toggles = [...document.querySelectorAll("button[aria-expanded]")];

    expect(toggles).toHaveLength(2);
    for (const toggle of toggles) expect(toggle.getAttribute("tabindex")).toBe("0");
  });

  test("gives exactly one row an explicit Tab stop, the first row when nothing is selected", async () => {
    const rows = await render();

    expect(rows).toHaveLength(3);
    expect(tabStops(rows)).toEqual([rows[0] as HTMLAnchorElement]);
    for (const row of rows.slice(1)) expect(row.getAttribute("tabindex")).toBe("-1");
  });

  test("puts the Tab stop on the selected row", async () => {
    const rows = await render("p1:9047");

    expect(tabStops(rows)).toEqual([rows[2] as HTMLAnchorElement]);
  });

  test("moves focus and the Tab stop between rows with the arrow, Home, and End keys", async () => {
    const rows = await render();
    const [first, second, third] = rows;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("expected three pull request rows");
    }
    await act(async () => first.focus());

    await press(first, "ArrowDown");
    expect(document.activeElement).toBe(second);
    expect(tabStops(rows)).toEqual([second]);

    await press(second, "ArrowDown");
    expect(document.activeElement).toBe(third);

    await press(third, "ArrowDown");
    expect(document.activeElement).toBe(third);

    await press(third, "ArrowUp");
    expect(document.activeElement).toBe(second);

    await press(second, "Home");
    expect(document.activeElement).toBe(first);

    await press(first, "End");
    expect(document.activeElement).toBe(third);
  });

  test("keeps focus on a row after it is clicked", async () => {
    const rows = await render();
    const second = rows[1] as HTMLElement;

    await act(async () => second.click());

    expect(document.activeElement).toBe(second);
  });

  test("keeps the PR number outside the truncating repo name", async () => {
    await render();
    const number = [...document.querySelectorAll("[data-pull-number]")][0];

    expect(number?.textContent).toBe("#640");
    expect(number?.className).not.toContain("truncate");
    expect(number?.className).toContain("shrink-0");
  });
});
