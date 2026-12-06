import { describe, expect, test } from "bun:test";
import {
  heldShift,
  releaseStep,
  rowOffset,
  transcriptEnd,
} from "../../../../src/components/thread/crew/readerHold.ts";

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

describe("heldShift", () => {
  test("lifts a reply that outgrew its held box so its last line stays on the box's bottom", () => {
    expect(heldShift({ gap: -346, grown: 0 })).toBe(-346);
  });

  test("lowers a reply that shrank inside its held box so its last line stays on the box's bottom", () => {
    expect(heldShift({ gap: 346, grown: 0 })).toBe(346);
  });

  test("leaves text the stream adds after the rewrap below the box for its engine to reveal", () => {
    expect(heldShift({ gap: -374, grown: 28 })).toBe(-346);
  });

  test("lets the reply sit at the top of its box once the box has grown past the rewrap", () => {
    expect(heldShift({ gap: -20, grown: 28 })).toBe(0);
  });

  test("does not move a reply that fills its box", () => {
    expect(heldShift({ gap: 0, grown: 0 })).toBe(0);
  });
});

describe("transcriptEnd", () => {
  test("keeps the end on the floor while rows grow into the room below them", () => {
    expect(transcriptEnd({ rows: 341, floor: 584 })).toBe(584);
    expect(transcriptEnd({ rows: 409, floor: 584 })).toBe(584);
  });

  test("moves the end with the rows once they reach past the floor", () => {
    expect(transcriptEnd({ rows: 640, floor: 584 })).toBe(640);
  });
});
