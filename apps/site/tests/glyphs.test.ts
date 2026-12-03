import { describe, expect, test } from "bun:test";

import { asciiBar, brailleChar, scrambleGlyph } from "../src/lib/ascii/glyphs.ts";

describe("asciiBar", () => {
  test("draws an empty track for no progress", () => {
    expect(asciiBar(0, 4)).toBe("░░░░");
  });

  test("fills whole cells and shades the partial one", () => {
    expect(asciiBar(0.5, 4)).toBe("██░░");
    expect(asciiBar(0.625, 4)).toBe("██▒░");
  });

  test("clamps progress outside 0 to 1", () => {
    expect(asciiBar(2, 3)).toBe("███");
    expect(asciiBar(-1, 3)).toBe("░░░");
  });
});

describe("braille and scramble", () => {
  test("maps dot masks to Braille code points", () => {
    expect(brailleChar(0)).toBe("⠀");
    expect(brailleChar(0xff)).toBe("⣿");
  });

  test("settles each letter left to right and then stays settled", () => {
    expect(scrambleGlyph(0, 0, 0, 7)).not.toBeNull();
    expect(scrambleGlyph(0, 0, 10, 7)).toBeNull();
    expect(scrambleGlyph(30, 30, 0.4, 7)).not.toBeNull();
    expect(scrambleGlyph(2, 2, 0.4, 7)).toBeNull();
  });
});
