import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceTab } from "../../../src/lib/workspaceTabs.ts";
import type * as Motion from "motion/react";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type OverflowModule = typeof import("../../../src/components/shell/WorkspaceTabOverflow.tsx");
type PartsModule = typeof import("../../../src/components/shell/WorkspaceTabParts.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const ADA: WorkspaceTab = { kind: "agent", agentId: "ada" };
const PLAN: WorkspaceTab = { kind: "thread", threadId: "plan" };
const WORKER: WorkspaceTab = { kind: "thread", threadId: "worker" };
const PLAN_THREAD = makeThread("plan", { title: "Plan" });
const WORKER_THREAD = makeThread("worker", { title: "Worker" });
const LEAD = makeAgent("lead", "lead-thread", { name: "Lead" });

let client: ClientModule;
let overflow: OverflowModule;
let parts: PartsModule;
let motion: typeof Motion;
let root: Root | null = null;

beforeAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  overflow = await import("../../../src/components/shell/WorkspaceTabOverflow.tsx");
  parts = await import("../../../src/components/shell/WorkspaceTabParts.tsx");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const listOf = (scrollWidth: number) => {
  const list = document.createElement("div");
  Object.defineProperty(list, "clientWidth", { configurable: true, value: 600 });
  Object.defineProperty(list, "scrollWidth", { configurable: true, value: scrollWidth });
  document.body.append(list);
  return list;
};

const renderOverflow = async (list: HTMLElement, onSelect = mock((_tab: WorkspaceTab) => {})) => {
  const host = document.createElement("div");
  document.body.append(host);
  const items = [
    {
      tab: ADA,
      key: "agent:ada",
      label: "Ada",
      icon: <svg data-tab-icon="ada" />,
      active: false,
    },
    {
      tab: PLAN,
      key: "thread:plan",
      label: "Plan",
      icon: <parts.ThreadTabLeading thread={PLAN_THREAD} workerParent={undefined} active />,
      active: true,
    },
    {
      tab: WORKER,
      key: "thread:worker",
      label: "Worker",
      icon: <parts.ThreadTabLeading thread={WORKER_THREAD} workerParent={LEAD} active={false} />,
      active: false,
    },
  ];
  await act(async () => {
    root = client.createRoot(host);
    root.render(<overflow.WorkspaceTabOverflow list={list} items={items} onSelect={onSelect} />);
  });
  return { host, onSelect };
};

describe("workspace tab overflow control", () => {
  test("is absent while every tab fits in the strip", async () => {
    const { host } = await renderOverflow(listOf(600));
    expect(host.querySelector("button")).toBeNull();
  });

  test("appears as a labelled button when the strip overflows", async () => {
    const { host } = await renderOverflow(listOf(1800));
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Show all open tabs"]',
    );
    expect(trigger).not.toBeNull();
  });
  test("lists every open tab, marks the active one, and selects a tab from the menu", async () => {
    const { host, onSelect } = await renderOverflow(listOf(1800));
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Show all open tabs"]',
    );
    if (trigger === null) throw new Error("The overflow control did not render.");
    await act(async () => trigger.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Ada", "Plan", "Worker"]);
    expect(items[1]?.getAttribute("aria-current")).toBe("true");
    await act(async () => items[0]?.click());
    expect(onSelect).toHaveBeenCalledWith(ADA);
  });

  test("leads every menu item with the icon its tab shows", async () => {
    const { host } = await renderOverflow(listOf(1800));
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Show all open tabs"]',
    );
    if (trigger === null) throw new Error("The overflow control did not render.");
    await act(async () => trigger.click());
    const [ada, plan, worker] = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const leading = (item: HTMLElement | undefined) => item?.firstElementChild ?? null;

    expect(leading(ada)?.getAttribute("data-tab-icon")).toBe("ada");
    expect(leading(plan)?.tagName.toLowerCase()).toBe("svg");
    expect(leading(worker)?.getAttribute("title")).toBe("Worker\nSubagent of Lead");
    expect(leading(worker)?.querySelector(".bot-identicon")).toBeNull();
    expect(leading(worker)?.querySelector("svg")?.innerHTML).toBe(leading(plan)?.innerHTML);
  });
});
