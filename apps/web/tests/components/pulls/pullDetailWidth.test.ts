import { describe, expect, test } from "bun:test";
import {
  dragSidebarWidth,
  keyResizeSidebarWidth,
  parseStoredSidebarWidth,
} from "../../../src/components/preview/sidebarModel.ts";
import { PULL_DETAIL, pullDetailBounds } from "../../../src/components/pulls/pullDetailWidth.ts";

describe("pull request detail width", () => {
  test("defaults to 400px between a 320px min and a 720px max", () => {
    expect(PULL_DETAIL).toMatchObject({ min: 320, max: 720, initial: 400 });
    expect(parseStoredSidebarWidth(null, PULL_DETAIL)).toBe(400);
    expect(parseStoredSidebarWidth("not a width", PULL_DETAIL)).toBe(400);
  });

  test("clamps a stored width to the pull request bounds", () => {
    expect(parseStoredSidebarWidth("200", PULL_DETAIL)).toBe(320);
    expect(parseStoredSidebarWidth("1200", PULL_DETAIL)).toBe(720);
    expect(parseStoredSidebarWidth("455.6", PULL_DETAIL)).toBe(456);
  });

  test("caps the max at 60% of the row so the list keeps room", () => {
    expect(pullDetailBounds(null).max).toBe(720);
    expect(pullDetailBounds(1600).max).toBe(720);
    expect(pullDetailBounds(900).max).toBe(540);
    expect(pullDetailBounds(400).max).toBe(320);
  });

  test("drags and nudges within the row-capped bounds", () => {
    const bounds = pullDetailBounds(900);

    expect(dragSidebarWidth(400, 1000, 900, bounds)).toBe(500);
    expect(dragSidebarWidth(400, 1000, 100, bounds)).toBe(540);
    expect(dragSidebarWidth(400, 1000, 1400, bounds)).toBe(320);
    expect(keyResizeSidebarWidth(400, "ArrowLeft", bounds)).toBe(416);
    expect(keyResizeSidebarWidth(400, "End", bounds)).toBe(540);
    expect(keyResizeSidebarWidth(400, "Home", bounds)).toBe(320);
  });
});
