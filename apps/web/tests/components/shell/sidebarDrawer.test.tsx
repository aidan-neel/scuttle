import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type DrawerModule = typeof import("../../../src/components/shell/SidebarDrawer.tsx");
type MediaModule = typeof import("../../../src/lib/sidebarDrawer.ts");

let client: ClientModule;
let routerModule: RouterModule;
let drawer: DrawerModule;
let media: MediaModule;
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/drawer", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  drawer = await import("../../../src/components/shell/SidebarDrawer.tsx");
  media = await import("../../../src/lib/sidebarDrawer.ts");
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

const DRAWER = '[role="dialog"][aria-label="Sidebar"]';

function Shell() {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { Link } = routerModule;
  const { NarrowSidebarButton, SidebarDrawer } = drawer;
  return (
    <div ref={setContainer} data-shell="">
      <NarrowSidebarButton open={open} onToggle={() => setOpen(!open)} />
      {container !== null && (
        <SidebarDrawer open={open} onOpenChange={setOpen} container={container}>
          <Link to="/threads/$threadId" params={{ threadId: "b" }}>
            Thread B
          </Link>
          <button type="button" onClick={() => setOpen(false)}>
            Collapse sidebar
          </button>
        </SidebarDrawer>
      )}
    </div>
  );
}

const renderShell = async () => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const router = createRouter({
    routeTree: createRootRoute({ component: Shell }),
    history: createMemoryHistory({ initialEntries: ["/threads/a"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await router.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
  for (let tries = 0; tries < 20 && !document.querySelector("button[aria-expanded]"); tries++) {
    await settle();
  }
  return router;
};

const toggleButton = () => {
  const button = document.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (button === null) throw new Error("The narrow sidebar toggle did not render.");
  return button;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const openDrawer = async () => {
  await act(async () => toggleButton().click());
  await settle();
  expect(document.querySelector(DRAWER)).not.toBeNull();
};

const isClosed = async () => {
  await settle();
  return (
    document.querySelector(DRAWER) === null &&
    document.querySelector("[data-sidebar-drawer][hidden]") !== null
  );
};

describe("narrow sidebar drawer", () => {
  test("starts closed and opens from the header toggle with its state announced", async () => {
    await renderShell();
    expect(document.querySelector(DRAWER)).toBeNull();
    expect(document.querySelector("[data-shell] [data-sidebar-drawer][hidden]")).not.toBeNull();
    expect(toggleButton().getAttribute("aria-expanded")).toBe("false");
    expect(toggleButton().getAttribute("aria-label")).toBe("Open sidebar");

    await openDrawer();
    expect(toggleButton().getAttribute("aria-expanded")).toBe("true");
    expect(toggleButton().getAttribute("aria-label")).toBe("Close sidebar");
  });

  test("Escape closes the open drawer", async () => {
    await renderShell();
    await openDrawer();
    const popup = document.querySelector(DRAWER);
    await act(async () => {
      popup?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(await isClosed()).toBe(true);
  });

  test("pressing the scrim closes the open drawer", async () => {
    await renderShell();
    await openDrawer();
    const scrim = document.querySelector(".scrim-backdrop");
    expect(scrim).not.toBeNull();
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        const init = { bubbles: true, cancelable: true, button: 0 };
        const event = type.startsWith("pointer")
          ? new PointerEvent(type, { ...init, pointerType: "mouse" })
          : new MouseEvent(type, init);
        scrim?.dispatchEvent(event);
      }
    });
    expect(await isClosed()).toBe(true);
  });

  test("navigating from a link in the drawer closes it", async () => {
    const router = await renderShell();
    await openDrawer();
    const link = [...document.querySelectorAll(`${DRAWER} a`)].find(
      (node) => node.textContent === "Thread B",
    );
    await act(async () => {
      link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(await isClosed()).toBe(true);
    expect(router.state.location.pathname).toBe("/threads/b");
  });

  test("navigating to the location already shown still closes the drawer", async () => {
    const router = await renderShell();
    await openDrawer();
    await act(async () => {
      void router.navigate({ to: "/threads/$threadId", params: { threadId: "a" } });
    });
    expect(await isClosed()).toBe(true);
  });

  test("the drawer's own sidebar button closes it", async () => {
    await renderShell();
    await openDrawer();
    const close = [...document.querySelectorAll<HTMLButtonElement>(`${DRAWER} button`)].find(
      (node) => node.textContent === "Collapse sidebar",
    );
    await act(async () => close?.click());
    expect(await isClosed()).toBe(true);
  });
});

describe("media query hook", () => {
  test("follows the query as the viewport crosses the breakpoint", async () => {
    const listeners = new Set<() => void>();
    let matches = true;
    const realMatchMedia = window.matchMedia;
    window.matchMedia = (query: string) =>
      Object.defineProperties(realMatchMedia.call(window, query), {
        matches: { value: matches },
        addEventListener: { value: (_: string, listener: () => void) => listeners.add(listener) },
        removeEventListener: {
          value: (_: string, listener: () => void) => listeners.delete(listener),
        },
      });
    const seen: boolean[] = [];
    function Probe() {
      seen.push(media.useMediaQuery(media.NARROW_VIEWPORT_QUERY));
      return null;
    }
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = client.createRoot(host);
      root.render(<Probe />);
    });
    await act(async () => {
      matches = false;
      for (const listener of listeners) listener();
    });
    window.matchMedia = realMatchMedia;
    expect(seen.at(0)).toBe(true);
    expect(seen.at(-1)).toBe(false);
  });
});
