import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  revealScrollLeft,
  TAB_LIST_FADE_PX,
  tabListEdges,
} from "../../../src/components/shell/useTabListScroll.ts";
import { WorkspaceTabButton } from "../../../src/components/shell/WorkspaceTabParts.tsx";

const TAB_WIDTH = 120;
const GAP = 6;
const VIEW_WIDTH = 600;
const TAB_COUNT = 9;
const SCROLL_WIDTH = TAB_COUNT * (TAB_WIDTH + GAP) + 32;

const tabAt = (index: number) => ({ left: index * (TAB_WIDTH + GAP), width: TAB_WIDTH });
const view = (scrollLeft: number) => ({
  scrollLeft,
  clientWidth: VIEW_WIDTH,
  scrollWidth: SCROLL_WIDTH,
});

const fullyVisible = (scrollLeft: number, tab: { left: number; width: number }) => {
  const visibleStart = scrollLeft + (scrollLeft > 0 ? TAB_LIST_FADE_PX : 0);
  const visibleEnd = scrollLeft + VIEW_WIDTH - TAB_LIST_FADE_PX;
  return tab.left >= visibleStart && tab.left + tab.width <= visibleEnd;
};

describe("revealScrollLeft", () => {
  test("keeps every active tab clear of both faded edges in an overflowing strip", () => {
    for (let index = 0; index < TAB_COUNT; index++) {
      for (const start of [0, 300, SCROLL_WIDTH - VIEW_WIDTH]) {
        const next = revealScrollLeft(view(start), tabAt(index));
        expect(fullyVisible(next, tabAt(index))).toBe(true);
      }
    }
  });

  test("leaves the strip alone when the active tab is already in view", () => {
    expect(revealScrollLeft(view(0), tabAt(1))).toBe(0);
    expect(revealScrollLeft(view(300), tabAt(4))).toBe(300);
  });

  test("never scrolls past either end of the strip", () => {
    expect(revealScrollLeft(view(500), tabAt(0))).toBe(0);
    const flushRight = { left: SCROLL_WIDTH - 40, width: 40 };
    expect(revealScrollLeft(view(0), flushRight)).toBe(SCROLL_WIDTH - VIEW_WIDTH);
  });

  test("shows the start of a tab wider than the strip", () => {
    const wide = { left: 400, width: 900 };
    expect(revealScrollLeft(view(0), wide)).toBe(400 - TAB_LIST_FADE_PX);
  });
});

describe("tabListEdges", () => {
  test("fades only the edges that hide tabs", () => {
    expect(tabListEdges(view(0))).toEqual({ start: false, end: true });
    expect(tabListEdges(view(300))).toEqual({ start: true, end: true });
    expect(tabListEdges(view(SCROLL_WIDTH - VIEW_WIDTH))).toEqual({ start: true, end: false });
    expect(tabListEdges({ scrollLeft: 0, clientWidth: 600, scrollWidth: 600 })).toEqual({
      start: false,
      end: false,
    });
  });
});

describe("WorkspaceTabButton layout", () => {
  const tabMarkup = (active: boolean) =>
    renderToStaticMarkup(
      <WorkspaceTabButton
        label="Fix the release pipeline"
        active={active}
        menu={{ rename: null, close: () => {}, closeOthers: null, closeToRight: null }}
        onSelect={() => {}}
        onPrefetch={() => {}}
      >
        <span className="truncate">Fix the release pipeline</span>
      </WorkspaceTabButton>,
    );
  const classesOf = (markup: string) => (/class="([^"]*)"/.exec(markup)?.[1] ?? "").split(/\s+/);

  test("keeps the active tab at its full width", () => {
    const classes = classesOf(tabMarkup(true));
    expect(classes).toContain("shrink-0");
    expect(classes).not.toContain("shrink");
  });

  test("stops inactive tabs shrinking at a readable floor without widening short tabs", () => {
    const classes = classesOf(tabMarkup(false));
    expect(classes).toContain("shrink");
    expect(classes).toContain("min-w-[min(7rem,max-content)]");
    expect(classes).not.toContain("shrink-0");
  });

  test("shows the full tab label on hover whether or not the tab is active", () => {
    for (const active of [true, false]) {
      expect(tabMarkup(active)).toContain('title="Fix the release pipeline"');
    }
  });
});
