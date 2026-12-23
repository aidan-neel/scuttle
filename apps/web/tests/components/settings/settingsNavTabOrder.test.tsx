import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type NavModule = typeof import("../../../src/components/settings/SettingsNav.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };
let original: object;
let client: typeof import("react-dom/client");
let router: typeof import("@tanstack/react-router");
let nav: NavModule;
let sections: typeof import("../../../src/components/settings/sections.ts");
let root: Root | null = null;

beforeAll(async () => {
  original = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...original,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  router = await import("@tanstack/react-router");
  nav = await import("../../../src/components/settings/SettingsNav.tsx");
  sections = await import("../../../src/components/settings/sections.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (node: () => ReactNode) => {
  const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
    router;
  const rootRoute = createRootRoute();
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    component: node,
  });
  const app = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute]),
    history: createMemoryHistory({ initialEntries: ["/settings/general"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await app.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={app} />);
  });

  return host;
};

const expectEverySectionTabbable = (host: HTMLElement) => {
  const links = [...host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Settings"] a')];

  expect(links).toHaveLength(sections.ALL_SECTIONS.length);
  for (const link of links) {
    expect(link.getAttribute("tabindex")).toBe("0");
    expect(link.className).toContain("focus-visible:shadow-focus");
  }
};

describe("Settings section links", () => {
  test("every section in the sidebar nav is in the WebKit Tab order", async () => {
    const host = await render(() => <nav.SettingsSidebarNav active="general" />);

    expectEverySectionTabbable(host);
  });

  test("every section in the compact nav is in the WebKit Tab order", async () => {
    const host = await render(() => <nav.SettingsNavCompact active="general" />);

    expectEverySectionTabbable(host);
  });

  test("the compact nav's back button is in the WebKit Tab order", async () => {
    const host = await render(() => <nav.SettingsNavCompact active="general" />);
    const back = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Back to workspace",
    );

    expect(back?.getAttribute("tabindex")).toBe("0");
  });
});
