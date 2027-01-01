import { describe, expect, it } from "bun:test";
import {
  DEFAULT_DISPLAY_FONT,
  DEFAULT_MONO_FONT,
  DEFAULT_SANS_FONT,
  DISPLAY_FONTS,
  MONO_FONTS,
  SANS_FONTS,
} from "../../src/lib/fonts.ts";

describe("font catalog", () => {
  it("includes every requested UI sans font", () => {
    const ids = SANS_FONTS.map((f) => f.id);
    expect(ids).toEqual([
      "inter",
      "geist",
      "geist-mono",
      "dm-sans",
      "hedvig-letters-sans",
      "opening-hours-sans",
    ]);
    expect(DEFAULT_SANS_FONT).toBe("inter");
  });

  it("defaults display font to same-as-sans and includes serif + all sans fonts", () => {
    expect(DEFAULT_DISPLAY_FONT).toBe("same");
    const ids = DISPLAY_FONTS.map((f) => f.id);
    expect(ids[0]).toBe("same");
    expect(ids).toContain("hedvig-letters-serif");
    expect(ids).toContain("lora");
    for (const sans of SANS_FONTS) {
      expect(ids).toContain(sans.id);
    }
  });

  it("provides a broad set of monospace fonts including Roboto, Geist, and JetBrains Mono", () => {
    expect(DEFAULT_MONO_FONT).toBe("jetbrains-mono");
    const ids = MONO_FONTS.map((f) => f.id);
    expect(ids).toContain("geist-mono");
    expect(ids).toContain("roboto-mono");
    expect(ids).toContain("jetbrains-mono");
    expect(ids.length).toBeGreaterThanOrEqual(10);
  });
});
