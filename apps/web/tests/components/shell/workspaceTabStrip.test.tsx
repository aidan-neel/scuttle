import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { useTabListScroll } from "../../../src/components/shell/useTabListScroll.ts";
import { useDesktopChrome } from "../../../src/components/shell/WindowControls.tsx";
import { WorkspaceTabOverflow } from "../../../src/components/shell/WorkspaceTabOverflow.tsx";
import { WorkspaceTabStrip } from "../../../src/components/shell/WorkspaceTabStrip.tsx";
import { WorkspaceTabBar } from "../../../src/components/shell/WorkspaceTabBar.tsx";
import { WorkspaceHeaderProvider } from "../../../src/components/shell/WorkspaceHeaderContext.tsx";
import { WorkspaceBoundary } from "../../../src/lib/workspace.tsx";
import { liveStore } from "../../../src/lib/liveStore.ts";
import * as renderMode from "../../../src/lib/renderMode.ts";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  liveStore.seed([]);
  Reflect.deleteProperty(window, "scuttleDesktop");
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const TAB_COUNT = 15;

function Strip({
  onNewThread,
  active = null,
}: {
  readonly onNewThread: () => void;
  readonly active?: number | null;
}) {
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const chrome = useDesktopChrome();
  const overflowing = useTabListScroll(list, active === null ? null : `tab-${active}`);
  return (
    <WorkspaceTabStrip
      titleBarRef={null}
      chrome={chrome}
      navigation={null}
      listRef={setList}
      slotRef={null}
      onNewThread={onNewThread}
      overflow={
        <WorkspaceTabOverflow
          list={list}
          items={[]}
          overflowing={overflowing}
          onSelect={() => undefined}
        />
      }
    >
      {Array.from({ length: TAB_COUNT }, (_, index) => (
        <button key={index} type="button" role="tab" aria-selected={index === active}>
          Tab {index}
        </button>
      ))}
    </WorkspaceTabStrip>
  );
}

const renderStrip = async (onNewThread: () => void = () => undefined) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Strip onNewThread={onNewThread} />);
  });
  const header = host.querySelector("header");
  const list = host.querySelector<HTMLElement>('[role="tablist"]');
  const plus = host.querySelector<HTMLButtonElement>('button[aria-label="New thread"]');
  if (header === null || list === null || plus === null) {
    throw new Error("The tab strip did not render its header, tab list and New thread button.");
  }
  return { header, list, plus };
};

const scrollTo = async (list: HTMLElement, scrollLeft: number) => {
  Object.defineProperty(list, "clientWidth", { configurable: true, value: 600 });
  Object.defineProperty(list, "scrollWidth", { configurable: true, value: 1800 });
  Object.defineProperty(list, "scrollLeft", { configurable: true, writable: true, value: 0 });
  list.scrollLeft = scrollLeft;
  await act(async () => list.dispatchEvent(new Event("scroll")));
  return {
    start: list.hasAttribute("data-overflow-start"),
    end: list.hasAttribute("data-overflow-end"),
  };
};

const TAB_PX = 120;
const BAR_PX = 600;
const ACTIONS_PX = 28;
const LAST_TAB = TAB_COUNT - 1;
const SCROLL_END = TAB_COUNT * TAB_PX - BAR_PX;

const layOutTabs = (list: HTMLElement) => {
  const bar = { width: BAR_PX, content: TAB_COUNT * TAB_PX };
  let scrollLeft = 0;
  Object.defineProperty(list, "clientWidth", { configurable: true, get: () => bar.width });
  Object.defineProperty(list, "scrollWidth", { configurable: true, get: () => bar.content });
  Object.defineProperty(list, "scrollLeft", {
    configurable: true,
    get: () => scrollLeft,
    set: (value: number) => {
      scrollLeft = Math.min(Math.max(value, 0), bar.content - bar.width);
    },
  });
  for (const [index, tab] of [...list.querySelectorAll('[role="tab"]')].entries()) {
    Object.defineProperty(tab, "offsetLeft", { configurable: true, value: index * TAB_PX });
    Object.defineProperty(tab, "offsetWidth", { configurable: true, value: TAB_PX });
  }
  return bar;
};

const activate = async (index: number) => {
  await act(async () => root?.render(<Strip onNewThread={() => undefined} active={index} />));
};

const headerActionsButton = () => {
  const button = document.createElement("button");
  button.setAttribute("aria-label", "Bot actions");
  return button;
};

const remountHeaderActions = async (
  header: HTMLElement,
  list: HTMLElement,
  bar: { width: number },
) => {
  const slot = header.lastElementChild;
  if (slot === null) throw new Error("The tab strip did not render its header actions slot.");
  await act(async () => {
    slot.replaceChildren();
    bar.width = BAR_PX + ACTIONS_PX;
    list.scrollLeft = Math.min(list.scrollLeft, list.scrollWidth - list.clientWidth);
    bar.width = BAR_PX;
    slot.append(headerActionsButton());
  });
};

const RENAME_GROWTH_PX = 13;

const widenLastTab = (list: HTMLElement, bar: { content: number }) => {
  const tab = list.querySelectorAll('[role="tab"]')[LAST_TAB];
  if (tab === undefined) throw new Error("The tab strip did not render its last tab.");
  Object.defineProperty(tab, "offsetWidth", {
    configurable: true,
    value: TAB_PX + RENAME_GROWTH_PX,
  });
  bar.content += RENAME_GROWTH_PX;
  return tab;
};

const renameLastTab = async (list: HTMLElement, bar: { content: number }) => {
  await act(async () => {
    const label = widenLastTab(list, bar).lastChild;
    if (label === null) throw new Error("The last tab rendered no label text.");
    label.nodeValue = `${LAST_TAB} renamed`;
  });
};

const scrolledToStart = async (list: HTMLElement) => {
  list.scrollLeft = 0;
  await act(async () => list.dispatchEvent(new Event("scroll")));
};

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const resizeCallbacks: Array<() => void> = [];
const resizeTargets = new Set<Element>();

class RecordingResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeCallbacks.push(() => callback([], this));
  }
  observe(target: Element) {
    resizeTargets.add(target);
  }
  unobserve(target: Element) {
    resizeTargets.delete(target);
  }
  disconnect() {
    resizeTargets.clear();
  }
}

describe("WorkspaceTabStrip", () => {
  test("shows only the agent name and live status on the active agent tab", async () => {
    using _renderer = spyOn(renderMode, "useSoftwareRenderer").mockReturnValue(false);
    const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } =
      await import("@tanstack/react-router");
    const controller = createWorkspaceController({ kind: "local" });
    const agent = makeAgent("crab", "primary", { name: "Crab", lastSummary: "Investigating drag" });
    const thread = makeThread(agent.primaryThreadId, { title: "Fix board drag on Windows" });
    controller.store.dispatch({
      kind: "loaded",
      projects: [],
      providers: [],
      agents: [agent],
      threads: [thread],
    });
    const since = new Date(Date.now() - 2000).toISOString();
    controller.liveStore.seed([
      {
        threadId: thread.id,
        roundStartedAt: since,
        turnStartedAt: since,
        activity: { kind: "thinking", since },
      },
    ]);
    const pathname = `/bots/${agent.id}`;
    function Bar() {
      return (
        <WorkspaceBoundary controller={controller}>
          <WorkspaceHeaderProvider>
            <WorkspaceTabBar
              pathname={pathname}
              chrome={useDesktopChrome()}
              sidebar="expanded"
              onToggleSidebar={() => undefined}
              onNewThread={() => undefined}
              titleBarRef={null}
              tabActionsRef={{ current: null }}
            />
          </WorkspaceHeaderProvider>
        </WorkspaceBoundary>
      );
    }
    const router = createRouter({
      routeTree: createRootRoute({ component: Bar }),
      history: createMemoryHistory({ initialEntries: [pathname] }),
    });
    await router.load();
    const host = document.body.appendChild(document.createElement("div"));
    await act(async () => {
      root = client.createRoot(host);
      root.render(<RouterProvider router={router} />);
    });
    const tab = host.querySelector('[role="tab"][aria-selected="true"]');
    expect(tab?.getAttribute("aria-label")).toBe("Crab");
    expect(tab?.textContent).toMatch(/^CrabWorking\d+s$/);
    expect(tab?.textContent).not.toContain("/");
    expect(tab?.textContent).not.toContain(thread.title);
    const spinner = 'svg[role="img"][aria-label="Working"]';
    expect(tab?.querySelector(spinner)?.classList.contains("animate-spinner")).toBe(true);

    await act(async () => controller.liveStore.seed([]));
    expect(tab?.querySelector(spinner)).toBeNull();
  });

  test("keeps New thread outside the scrolling tab list so overflow never hides it", async () => {
    const { list, plus } = await renderStrip();

    expect(list.contains(plus)).toBe(false);
    expect(list.querySelectorAll('[role="tab"]')).toHaveLength(TAB_COUNT);
    expect([...list.children].every((child) => child.getAttribute("role") === "tab")).toBe(true);
  });

  test("pins New thread right after the tab list and before the header actions slot", async () => {
    const { header, list, plus } = await renderStrip();
    const children = [...header.children];
    const listIndex = children.indexOf(list);
    const slot = header.lastElementChild;

    expect(children.indexOf(plus)).toBe(listIndex + 1);
    expect(slot?.previousElementSibling).toBe(plus);
    expect(slot?.className).toContain("ml-auto");
  });

  test("contains the tab list without a drag region or window controls on web", async () => {
    const { header, list } = await renderStrip();
    expect(header.getAttribute("aria-label")).toBe("Workspace title bar");
    expect(header.contains(list)).toBe(true);
    expect(header.classList.contains("desktop-drag")).toBe(false);
    expect(header.querySelector('[aria-label="Window controls"]')).toBeNull();
  });

  test("shows the overflow menu trigger only when tabs no longer fit", async () => {
    const { header, list } = await renderStrip();
    const trigger = () => header.querySelector('button[aria-label="Show all open tabs"]');
    expect(trigger()).toBeNull();
    const bar = layOutTabs(list);
    await act(async () => list.dispatchEvent(new Event("scroll")));
    expect(trigger()).not.toBeNull();
    bar.width = bar.content;
    await act(async () => list.dispatchEvent(new Event("scroll")));
    expect(trigger()).toBeNull();
  });

  test.each(["win32", "darwin"] as const)(
    "routes title bar events to the %s bridge",
    async (platform) => {
      let toggles = 0;
      Reflect.set(window, "scuttleDesktop", {
        info: { platform },
        minimizeWindow: () => undefined,
        toggleMaximizeWindow: () => {
          toggles += 1;
        },
        closeWindow: () => undefined,
      });
      const { header, plus } = await renderStrip();
      const controls = header.querySelector('[aria-label="Window controls"]');
      expect(header.classList.contains("desktop-drag")).toBe(true);
      if (platform === "win32") {
        expect(
          [...header.querySelectorAll('[aria-label="Window controls"] button')].map((button) =>
            button.getAttribute("aria-label"),
          ),
        ).toEqual(["Minimize", "Maximize", "Close"]);
      } else {
        expect(controls).toBeNull();
      }
      plus.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(toggles).toBe(0);
      header.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(toggles).toBe(1);
    },
  );

  test("keeps New thread clickable and full size inside the title bar", async () => {
    let clicks = 0;
    const { plus } = await renderStrip(() => {
      clicks += 1;
    });

    expect(plus.className).toContain("desktop-no-drag");
    expect(plus.className).toContain("shrink-0");
    await act(async () => plus.click());
    expect(clicks).toBe(1);
  });

  test("fades only the tab list edges that hide tabs as it scrolls", async () => {
    const { list } = await renderStrip();

    expect(list.className).toContain("mask-[linear-gradient(");
    expect(await scrollTo(list, 0)).toEqual({ start: false, end: true });
    expect(await scrollTo(list, 600)).toEqual({ start: true, end: true });
    expect(await scrollTo(list, 1200)).toEqual({ start: true, end: false });
  });

  test("keeps the active last tab clear of New thread when header actions remount within a frame", async () => {
    const { header, list } = await renderStrip();
    header.lastElementChild?.append(headerActionsButton());
    const bar = layOutTabs(list);
    await activate(LAST_TAB);
    expect(list.scrollLeft).toBe(SCROLL_END);

    await remountHeaderActions(header, list, bar);

    expect(list.scrollLeft).toBe(SCROLL_END);
    expect(list.hasAttribute("data-overflow-end")).toBe(false);
  });

  test("leaves the bar where the user scrolled it when header actions remount", async () => {
    const { header, list } = await renderStrip();
    const bar = layOutTabs(list);
    await activate(LAST_TAB);
    list.scrollLeft = 0;
    await act(async () => list.dispatchEvent(new Event("scroll")));

    await remountHeaderActions(header, list, bar);

    expect(list.scrollLeft).toBe(0);
  });

  test("scrolls the renamed active last tab fully into view when it widens in view", async () => {
    const { list } = await renderStrip();
    const bar = layOutTabs(list);
    await activate(LAST_TAB);
    expect(list.scrollLeft).toBe(SCROLL_END);

    await renameLastTab(list, bar);

    expect(list.scrollLeft).toBe(SCROLL_END + RENAME_GROWTH_PX);
    expect(list.hasAttribute("data-overflow-end")).toBe(false);
  });

  test("leaves the bar where the user scrolled it when the active tab is renamed", async () => {
    const { list } = await renderStrip();
    const bar = layOutTabs(list);
    await activate(LAST_TAB);
    await scrolledToStart(list);

    await renameLastTab(list, bar);

    expect(list.scrollLeft).toBe(0);
    expect(list.hasAttribute("data-overflow-end")).toBe(true);
  });

  test("coalesces a burst of resizes into one adjustment on the next frame", async () => {
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = RecordingResizeObserver;
    try {
      const { list } = await renderStrip();
      const bar = layOutTabs(list);
      await activate(LAST_TAB);
      const reads = { count: 0 };
      const clientWidth = Object.getOwnPropertyDescriptor(list, "clientWidth");
      Object.defineProperty(list, "clientWidth", {
        configurable: true,
        get: () => {
          reads.count += 1;
          return bar.width;
        },
      });

      for (let burst = 0; burst < 5; burst += 1) {
        for (const callback of resizeCallbacks) callback();
      }
      expect(reads.count).toBe(0);

      await act(nextFrame);
      const afterOneFrame = reads.count;
      await act(nextFrame);
      expect(afterOneFrame).toBeGreaterThan(0);
      expect(reads.count).toBe(afterOneFrame);
      if (clientWidth !== undefined) Object.defineProperty(list, "clientWidth", clientWidth);
    } finally {
      globalThis.ResizeObserver = original;
      resizeCallbacks.length = 0;
      resizeTargets.clear();
    }
  });

  test("scrolls the active last tab into view when it resizes without a DOM change", async () => {
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = RecordingResizeObserver;
    try {
      const { list } = await renderStrip();
      const bar = layOutTabs(list);
      const tabs = [...list.querySelectorAll('[role="tab"]')];
      const lastTab = tabs[LAST_TAB];
      if (lastTab === undefined) throw new Error(`Expected tab ${LAST_TAB} to render`);

      await activate(0);
      await activate(LAST_TAB);
      expect(resizeTargets.has(list)).toBe(true);
      expect(tabs.filter((tab) => resizeTargets.has(tab))).toEqual([lastTab]);

      await act(async () => {
        widenLastTab(list, bar);
        for (const callback of resizeCallbacks) callback();
        await nextFrame();
      });

      expect(list.scrollLeft).toBe(SCROLL_END + RENAME_GROWTH_PX);
      expect(list.hasAttribute("data-overflow-end")).toBe(false);
    } finally {
      globalThis.ResizeObserver = original;
      resizeCallbacks.length = 0;
      resizeTargets.clear();
    }
  });
});
