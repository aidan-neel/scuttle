import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { ANCHOR_RESERVE } from "../../../src/components/thread/pinRules.ts";
import type { ScrollHold } from "../../../src/components/thread/useStickToBottom.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeTurn } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ListModule = typeof import("../../../src/components/thread/ThreadTurnList.tsx");
type MotionModule = typeof import("motion/react");

const THREAD = "thread-1";
const RESERVE_PX = 600;
function reserveTo(box: HTMLElement | null) {
  if (box === null) return undefined;
  box.style.setProperty(ANCHOR_RESERVE, `${RESERVE_PX}px`);
  return () => box.style.removeProperty(ANCHOR_RESERVE);
}

const scrollHold: ScrollHold = {
  isPinned: () => true,
  holdPlace: () => () => {},
  holdEnd: () => () => {},
  travelLeft: () => 0,
  anchorReserve: (box) => reserveTo(box),
  overflowReserve: (box) => reserveTo(box),
};

const RESERVE = `var(${ANCHOR_RESERVE}, 0px)`;

let client: ClientModule;
let listModule: ListModule;
let motion: MotionModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  listModule = await import("../../../src/components/thread/ThreadTurnList.tsx");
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

const turn = (id: string) =>
  makeTurn(THREAD, id, { status: "completed", assistantMessage: `Reply ${id}` });

async function renderList(
  turns: ReadonlyArray<ThreadTurn>,
  anchorReserve: "group" | "overflow",
  anchoredTurnId: string | null = turns.at(-1)?.id ?? null,
): Promise<void> {
  const { ThreadTurnList } = listModule;
  const list = (
    <ThreadTurnList
      turns={turns}
      allTurns={turns}
      threadId={THREAD}
      scrollRef={createRef()}
      scrollHold={scrollHold}
      anchoredTurnId={anchoredTurnId}
      anchorReserve={anchorReserve}
      returnFocusId="composer"
      onRespondApproval={() => Promise.resolve()}
    />
  );
  await act(async () => {
    if (root === null) {
      const host = document.createElement("div");
      document.body.append(host);
      root = client.createRoot(host);
    }
    root.render(list);
  });
}

const article = (id: string) => {
  const element = document.querySelector<HTMLElement>(`article[data-turn-id="${id}"]`);
  if (element === null) throw new Error(`Turn ${id} is not on screen.`);
  return element;
};

const groupOf = (id: string) => article(id).closest<HTMLElement>("[data-turn-group]");

describe("anchored turn reserve", () => {
  test("the default reserve keeps the minimum height on the anchored turn", async () => {
    await renderList([turn("a"), turn("b")], "group");

    expect(groupOf("b")?.style.minHeight).toBe(RESERVE);
    expect(groupOf("b")?.style.getPropertyValue(ANCHOR_RESERVE)).toBe(`${RESERVE_PX}px`);
    expect(groupOf("a")?.style.minHeight).toBe("");
    expect(document.querySelector("[data-anchor-reserve]")).toBeNull();
  });

  test("an overflow reserve leaves the anchored turn at its own height", async () => {
    await renderList([turn("a"), turn("b")], "overflow");

    const reserve = groupOf("b")?.querySelector<HTMLElement>("[data-anchor-reserve]");
    expect(groupOf("b")?.style.minHeight).toBe("");
    expect(groupOf("b")?.style.getPropertyValue(ANCHOR_RESERVE)).toBe("");
    expect(reserve?.style.minHeight).toBe(RESERVE);
    expect(reserve?.style.getPropertyValue(ANCHOR_RESERVE)).toBe(`${RESERVE_PX}px`);
    expect(reserve?.className).toContain("absolute");
  });

  test("an overflow reserve moves to a new turn without remounting the earlier ones", async () => {
    await renderList([turn("a"), turn("b")], "overflow");
    const before = article("b");

    await renderList([turn("a"), turn("b"), turn("c")], "overflow");

    expect(article("b")).toBe(before);
    expect(groupOf("b")?.querySelector("[data-anchor-reserve]")).toBeNull();
    expect(groupOf("c")?.querySelector("[data-anchor-reserve]")).not.toBeNull();
  });

  test("an overflow reserve stays on a sent turn while its server copy replaces the optimistic one", async () => {
    const sent = { status: "running", userMessage: "Plan the release" } as const;
    await renderList([turn("a"), makeTurn(THREAD, "optimistic:1", sent)], "overflow");

    await renderList([turn("a"), makeTurn(THREAD, "b", sent)], "overflow", "optimistic:1");

    expect(groupOf("b")?.querySelector("[data-anchor-reserve]")).not.toBeNull();
  });
});
