import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { useTabListScroll } from "../../../src/components/shell/useTabListScroll.ts";
import { WorkspaceTabStrip } from "../../../src/components/shell/WorkspaceTabStrip.tsx";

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
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const TAB_COUNT = 15;

function Strip({ onNewThread }: { readonly onNewThread: () => void }) {
  const [list, setList] = useState<HTMLDivElement | null>(null);
  useTabListScroll(list, null);
  return (
    <WorkspaceTabStrip listRef={setList} slotRef={null} onNewThread={onNewThread}>
      {Array.from({ length: TAB_COUNT }, (_, index) => (
        <button key={index} type="button" role="tab" aria-selected={false}>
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

describe("WorkspaceTabStrip", () => {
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

  test("keeps New thread clickable and full size inside the desktop drag strip", async () => {
    let clicks = 0;
    const { header, plus } = await renderStrip(() => {
      clicks += 1;
    });

    expect(header.className).toContain("desktop-drag");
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
});
