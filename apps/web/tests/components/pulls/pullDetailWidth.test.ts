import { describe, expect, test } from "bun:test";
import {
  dragSidebarWidth,
  keyResizeSidebarWidth,
  parseStoredSidebarWidth,
} from "../../../src/components/preview/sidebarModel.ts";
import {
  fitsSplit,
  PULL_DETAIL,
  parsePullDetailWidth,
  pullDetailBounds,
} from "../../../src/components/pulls/pullDetailWidth.ts";

describe("pull request detail width", () => {
  test("defaults to 600px between a 420px min and a 1040px max", () => {
    expect(PULL_DETAIL).toMatchObject({ min: 420, max: 1040, initial: 600 });
    expect(parsePullDetailWidth(null, null)).toBe(600);
    expect(parsePullDetailWidth("not a width", null)).toBe(600);
  });

  test("clamps a stored width to the pull request bounds", () => {
    expect(parsePullDetailWidth("200", null)).toBe(420);
    expect(parsePullDetailWidth("1600", null)).toBe(1040);
    expect(parsePullDetailWidth("455.6", null)).toBe(456);
  });

  test("moves a returning user off the old 400px default to the new one", () => {
    expect(parsePullDetailWidth(null, "400")).toBe(600);
    expect(parsePullDetailWidth(null, "320")).toBe(600);
    expect(parsePullDetailWidth(null, "garbage")).toBe(600);
  });

  test("keeps an old width that was already wider than the new default", () => {
    expect(parsePullDetailWidth(null, "720")).toBe(720);
  });

  test("prefers the current stored width over the old one", () => {
    expect(parsePullDetailWidth("480", "720")).toBe(480);
  });

  test("caps the max at 72% of the row and leaves the list at least 360px", () => {
    expect(pullDetailBounds(null).max).toBe(1040);
    expect(pullDetailBounds(1800).max).toBe(1040);
    expect(pullDetailBounds(1150).max).toBe(790);
    expect(pullDetailBounds(1000).max).toBe(640);
    expect(pullDetailBounds(600).max).toBe(420);
  });

  test("splits only when the row fits the minimum pane beside a 360px list", () => {
    expect(fitsSplit(null)).toBe(true);
    expect(fitsSplit(780)).toBe(true);
    expect(fitsSplit(724)).toBe(false);
  });

  test("shows a stored width no wider than the row allows", () => {
    expect(parseStoredSidebarWidth("1000", pullDetailBounds(1000))).toBe(640);
  });

  test("drags and nudges within the row-capped bounds", () => {
    const bounds = pullDetailBounds(1000);

    expect(dragSidebarWidth(600, 1000, 960, bounds)).toBe(640);
    expect(dragSidebarWidth(600, 1000, 980, bounds)).toBe(620);
    expect(dragSidebarWidth(600, 1000, 1400, bounds)).toBe(420);
    expect(keyResizeSidebarWidth(600, "ArrowLeft", bounds)).toBe(616);
    expect(keyResizeSidebarWidth(600, "End", bounds)).toBe(640);
    expect(keyResizeSidebarWidth(600, "Home", bounds)).toBe(420);
  });
});
