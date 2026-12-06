import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  revealScrollLeft,
  TAB_LIST_FADE_PX,
  TAB_MIN_LABEL_PX,
  tabListEdges,
  tabFadeCut,
  widenedScrollLeft,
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

describe("tabFadeCut", () => {
  const LEAD = 28;
  const cutAtStart = (visible: number) => ({
    left: 300 - TAB_WIDTH + visible,
    width: TAB_WIDTH,
    lead: LEAD,
  });
  const cutAtEnd = (visible: number) => ({
    left: 300 + VIEW_WIDTH - visible,
    width: TAB_WIDTH,
    lead: LEAD,
  });

  test("hides a tab that would show only a sliver inside an edge fade", () => {
    expect(tabFadeCut(view(300), cutAtStart(TAB_LIST_FADE_PX - 3))).toBe("whole");
    expect(tabFadeCut(view(300), cutAtEnd(LEAD + TAB_LIST_FADE_PX - 3))).toBe("whole");
  });

  test("hides a tab whose icon clears the end fade but only a letter or two of its label", () => {
    expect(tabFadeCut(view(300), cutAtEnd(LEAD + TAB_LIST_FADE_PX + 10))).toBe("whole");
    expect(tabFadeCut(view(300), cutAtEnd(LEAD + TAB_LIST_FADE_PX + TAB_MIN_LABEL_PX - 1))).toBe(
      "whole",
    );
  });

  test("hides a tab whose label end barely clears the start fade", () => {
    expect(tabFadeCut(view(300), cutAtStart(TAB_LIST_FADE_PX + 10))).toBe("whole");
  });

  test("hides only the icon of a tab the start edge cuts into", () => {
    expect(tabFadeCut(view(300), cutAtStart(TAB_WIDTH - 10))).toBe("lead");
    expect(tabFadeCut(view(300), cutAtStart(TAB_LIST_FADE_PX + TAB_MIN_LABEL_PX + 1))).toBe("lead");
  });

  test("keeps a tab cut at the end that still shows a few letters of its label", () => {
    expect(tabFadeCut(view(300), cutAtEnd(LEAD + TAB_LIST_FADE_PX + TAB_MIN_LABEL_PX))).toBeNull();
  });

  test("leaves whole tabs and an unfaded edge alone", () => {
    expect(tabFadeCut(view(300), { ...tabAt(4), lead: LEAD })).toBeNull();
    expect(tabFadeCut(view(0), { left: 0, width: 10, lead: LEAD })).toBeNull();
  });
});

describe("widenedScrollLeft", () => {
  const tabs = Array.from({ length: TAB_COUNT }, (_, index) => tabAt(index));

  test("scrolls a widened strip back so the tab its start edge cuts shows whole", () => {
    const next = widenedScrollLeft(view(300), tabs, tabAt(5));

    expect(next).toBeLessThan(300);
    expect(fullyVisible(next, tabAt(2))).toBe(true);
    expect(fullyVisible(next, tabAt(5))).toBe(true);
  });

  test("stays put when no tab is cut at the start", () => {
    const aligned = tabAt(3).left - TAB_LIST_FADE_PX;

    expect(widenedScrollLeft(view(aligned), tabs, tabAt(5))).toBe(aligned);
    expect(widenedScrollLeft(view(0), tabs, tabAt(1))).toBe(0);
  });

  test("reads a strip whose sizes are prototype getters, as a DOM element's are", () => {
    class Strip {
      scrollLeft = 300;
      get clientWidth() {
        return VIEW_WIDTH;
      }
      get scrollWidth() {
        return SCROLL_WIDTH;
      }
    }

    expect(widenedScrollLeft(new Strip(), tabs, tabAt(5))).toBe(tabAt(2).left - TAB_LIST_FADE_PX);
  });

  test("stays put when showing the cut tab would push the active tab out of view", () => {
    expect(widenedScrollLeft(view(300), tabs, tabAt(6))).toBe(300);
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
  const tabMarkup = (active: boolean, label = "Fix the release pipeline") =>
    renderToStaticMarkup(
      <WorkspaceTabButton
        label={label}
        tabKey="thread:layout"
        active={active}
        menu={{ rename: null, close: () => {}, closeOthers: null, closeToRight: null }}
        onSelect={() => {}}
        onPrefetch={() => {}}
      >
        <span className="truncate">{label}</span>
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
    expect(classes).toContain("min-w-28");
    expect(classes).not.toContain("shrink-0");
    expect(classes.some((name) => name.includes("max-content"))).toBe(false);
  });

  test("keeps an inactive tab with a short title at its own width", () => {
    const classes = classesOf(tabMarkup(false, "REPO-1"));
    expect(classes).toContain("shrink-0");
    expect(classes).not.toContain("min-w-28");
  });

  test("shows the full tab label on hover whether or not the tab is active", () => {
    for (const active of [true, false]) {
      expect(tabMarkup(active)).toContain('title="Fix the release pipeline"');
    }
  });
});
