import { describe, expect, test } from "bun:test";
import { releaseStep, rowOffset } from "../../../../src/components/thread/crew/readerHold.ts";

describe("rowOffset", () => {
  test("holds a row where it sat before the rewrap until the ease starts", () => {
    expect(rowOffset({ from: 300, layout: 462, shift: 0, eased: 0 })).toBe(-162);
  });

  test("lets the row reach its new layout position once the ease ends", () => {
    expect(rowOffset({ from: 300, layout: 462, shift: 0, eased: 1 })).toBe(0);
  });

  test("keeps a row at the end off its layout by what a height engine has yet to ease in", () => {
    expect(rowOffset({ from: 900, layout: 1223, shift: -323, eased: 1 })).toBe(-323);
  });

  test("moves a row in proportion to the ease between where it sat and where it rests", () => {
    expect(rowOffset({ from: 300, layout: 400, shift: 0, eased: 0.25 })).toBe(-75);
  });
});

describe("releaseStep", () => {
  test("gives back held growth a small step at a time, so the scroll view carries each one", () => {
    expect(releaseStep(-323)).toBe(-307);
    expect(releaseStep(-10)).toBe(0);
  });

  test("gives back held shrinking at once, since that only clamps the offset", () => {
    expect(releaseStep(346)).toBe(0);
  });
});
