import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MorphHeight, shouldMorphHeight } from "../../../src/components/ui/MorphHeight.tsx";
import {
  ACTIVE_SELECTOR,
  HorizontalSlidingIndicator,
  measureSlide,
  sameSlideBox,
  type SlideNode,
  VerticalSlidingIndicator,
} from "../../../src/components/ui/SlidingTabIndicator.tsx";

const node = (
  box: Omit<SlideNode, "offsetParent">,
  offsetParent: SlideNode | null = null,
): SlideNode => ({ ...box, offsetParent });

const container = node({ offsetLeft: 300, offsetTop: 900, offsetWidth: 400, offsetHeight: 40 });

describe("measureSlide", () => {
  test("measures horizontally relative to the container, never the viewport", () => {
    const tab = node(
      { offsetLeft: 96, offsetTop: 4, offsetWidth: 64, offsetHeight: 28 },
      container,
    );
    expect(measureSlide(container, tab, "x", 0)).toEqual({
      offset: 96,
      size: 64,
      crossOffset: 4,
      crossSize: 28,
    });
  });

  test("applies the inset to both edges and clamps the width at zero", () => {
    const tab = node(
      { offsetLeft: 10, offsetTop: 0, offsetWidth: 40, offsetHeight: 36 },
      container,
    );
    expect(measureSlide(container, tab, "x", 8)).toMatchObject({ offset: 18, size: 24 });
    const tiny = node({ offsetLeft: 0, offsetTop: 0, offsetWidth: 6, offsetHeight: 36 }, container);
    expect(measureSlide(container, tiny, "x", 8)?.size).toBe(0);
  });

  test("sums offsets through positioned wrappers between the tab and the container", () => {
    const wrapper = node(
      { offsetLeft: 20, offsetTop: 30, offsetWidth: 200, offsetHeight: 200 },
      container,
    );
    const item = node(
      { offsetLeft: 4, offsetTop: 64, offsetWidth: 180, offsetHeight: 32 },
      wrapper,
    );
    expect(measureSlide(container, item, "y", 0)).toEqual({
      offset: 94,
      size: 32,
      crossOffset: 24,
      crossSize: 180,
    });
  });

  test("returns null when the container is not an offset ancestor", () => {
    const stray = node({ offsetLeft: 4, offsetTop: 4, offsetWidth: 10, offsetHeight: 10 });
    expect(measureSlide(container, stray, "x", 0)).toBeNull();
  });
});

describe("sameSlideBox", () => {
  const box = { offset: 1, size: 2, crossOffset: 3, crossSize: 4 };
  test("compares every measured edge", () => {
    expect(sameSlideBox(box, { ...box })).toBe(true);
    expect(sameSlideBox(box, { ...box, crossOffset: 5 })).toBe(false);
    expect(sameSlideBox(null, null)).toBe(true);
    expect(sameSlideBox(box, null)).toBe(false);
  });
});

describe("sliding indicator markup", () => {
  test("renders a hidden, CSS-anchored span with no layout projection", () => {
    const html = renderToStaticMarkup(
      <HorizontalSlidingIndicator activeKey="a" className="bottom-0 h-0.5 bg-fg" />,
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("pointer-events-none absolute bottom-0 h-0.5 bg-fg");
    expect(html).toContain("left:0");
    expect(html).toContain("opacity:0");
  });

  test("anchors vertical indicators to the top edge", () => {
    const html = renderToStaticMarkup(<VerticalSlidingIndicator activeKey="a" />);
    expect(html).toContain("top:0");
  });

  test("selects active tabs by any standard selected-state attribute", () => {
    expect(ACTIVE_SELECTOR).toContain("[aria-selected='true']");
    expect(ACTIVE_SELECTOR).toContain("[aria-pressed='true']");
    expect(ACTIVE_SELECTOR).toContain("[aria-checked='true']");
    expect(ACTIVE_SELECTOR).toContain("[aria-current='page']");
    expect(ACTIVE_SELECTOR).toContain("[data-active]:not([data-active='false'])");
  });
});

describe("MorphHeight", () => {
  test("only morphs after the first measurement and past sub-pixel jitter", () => {
    expect(shouldMorphHeight(null, 120)).toBe(false);
    expect(shouldMorphHeight(120, 120.4)).toBe(false);
    expect(shouldMorphHeight(120, 180)).toBe(true);
  });

  test("renders without a fixed height on first paint", () => {
    const html = renderToStaticMarkup(
      <MorphHeight className="outer" innerClassName="inner">
        <p>body</p>
      </MorphHeight>,
    );
    expect(html).toBe('<div class="outer"><div class="flow-root inner"><p>body</p></div></div>');
  });
});
