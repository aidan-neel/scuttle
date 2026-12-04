import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type PrimitivesModule = typeof import("../../../src/components/settings/primitives.tsx");

const MOTION = "settings-appearance-motion";
const THEME = "settings-appearance-theme";

let client: ClientModule;
let routerModule: RouterModule;
let primitives: PrimitivesModule;
let root: Root | null = null;
let scrolls: Array<{ id: string; options: ScrollIntoViewOptions }> = [];

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  primitives = await import("../../../src/components/settings/primitives.tsx");
  realMatchMedia = window.matchMedia.bind(window);
  Element.prototype.scrollIntoView = function (
    this: Element,
    options?: boolean | ScrollIntoViewOptions,
  ) {
    scrolls.push({ id: this.id, options: typeof options === "object" ? options : {} });
  };
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  scrolls = [];
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let realMatchMedia: typeof window.matchMedia;

const emulateReducedMotion = (reduce: boolean) => {
  window.matchMedia = (query: string) =>
    Object.defineProperty(realMatchMedia(query), "matches", {
      value: reduce && query.includes("prefers-reduced-motion"),
    });
};

const renderAppearance = async (initialEntry: string) => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const { SettingsGroup } = primitives;
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <SettingsGroup title="Theme" anchor={THEME}>
          <div />
        </SettingsGroup>
        <SettingsGroup title="Motion" anchor={MOTION}>
          <div />
        </SettingsGroup>
      </>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await router.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
};

const isHighlighted = (id: string) =>
  document.getElementById(id)?.hasAttribute("data-search-match") ?? false;

describe("settings group search reveal", () => {
  it("smoothly scrolls to and highlights only the group named by the hash", async () => {
    emulateReducedMotion(false);
    await renderAppearance(`/#${MOTION}`);

    expect(scrolls).toContainEqual({ id: MOTION, options: { behavior: "smooth", block: "start" } });
    expect(scrolls.every((scroll) => scroll.id === MOTION)).toBe(true);
    expect(isHighlighted(MOTION)).toBe(true);
    expect(isHighlighted(THEME)).toBe(false);
  });

  it("jumps without smooth scrolling when the user prefers reduced motion", async () => {
    emulateReducedMotion(true);
    await renderAppearance(`/#${MOTION}`);

    expect(scrolls).toContainEqual({ id: MOTION, options: { behavior: "auto", block: "start" } });
    expect(scrolls.some((scroll) => scroll.options.behavior === "smooth")).toBe(false);
  });

  it("leaves the page alone when no group is targeted", async () => {
    emulateReducedMotion(false);
    await renderAppearance("/");

    expect(scrolls).toEqual([]);
    expect(isHighlighted(MOTION)).toBe(false);
  });
});
