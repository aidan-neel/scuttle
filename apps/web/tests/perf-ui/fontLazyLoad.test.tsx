import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

const FONTS_PATH = Bun.resolveSync("../../src/lib/fonts.ts", import.meta.dir);
const GROUP_PATH = "../../src/components/settings/FontSettingsGroup.tsx";

let client: typeof import("react-dom/client");
let routerModule: typeof import("@tanstack/react-router");
let Group: typeof import("../../src/components/settings/FontSettingsGroup.tsx").FontSettingsGroup;
let originalFonts: typeof import("../../src/lib/fonts.ts");
let root: Root | null = null;
let ensured: string[] = [];
let preloadCalls = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  originalFonts = await import(FONTS_PATH);
  await mock.module(FONTS_PATH, () => ({
    ...originalFonts,
    ensureFontLoaded: (id: string) => {
      ensured.push(id);
    },
    preloadAllFonts: () => {
      preloadCalls += 1;
    },
  }));
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  Group = (await import(GROUP_PATH)).FontSettingsGroup;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  ensured = [];
  preloadCalls = 0;
});

afterAll(async () => {
  await mock.module(FONTS_PATH, () => originalFonts);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async () => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const routeTree = createRootRoute({ component: () => <Group /> });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const container = document.createElement("div");
  document.body.append(container);
  await router.load();
  root = client.createRoot(container);
  await act(async () => root?.render(<RouterProvider router={router} />));
};

describe("lazy font loading", () => {
  test("mounting Typography loads only the active fonts and never preloads every font", async () => {
    await mount();
    expect(preloadCalls).toBe(0);
    expect([...new Set(ensured)].sort()).toEqual(["inter", "jetbrains-mono", "same"]);
    expect(ensured).not.toContain("lora");
    expect(ensured).not.toContain("iosevka");
  });

  test("hovering a font option requests that font before selection", async () => {
    await mount();
    ensured = [];
    const trigger = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Interface font: Inter"]',
    );
    expect(trigger).not.toBeNull();
    await act(async () => trigger?.click());

    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (node) => node.textContent?.includes("DM Sans"),
    );
    expect(item).toBeDefined();
    await act(async () => {
      item?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(ensured).toContain("dm-sans");
  });
});
