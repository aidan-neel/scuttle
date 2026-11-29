import { describe, expect, test } from "bun:test";
import { cn, TEXT_SIZES } from "../../src/lib/utils.ts";

const css = await Bun.file(new URL("../../src/index.css", import.meta.url)).text();

describe("cn", () => {
  test("knows every text size the stylesheet defines", () => {
    const defined = [...css.matchAll(/^\s*--text-([a-z]+):/gm)].map((match) => match[1] ?? "");
    expect([...TEXT_SIZES].sort()).toEqual(defined.sort());
  });

  test("keeps a custom text size when a text colour follows it", () => {
    for (const size of TEXT_SIZES) {
      expect(cn(`text-${size}`, "text-fg-muted")).toBe(`text-${size} text-fg-muted`);
    }
  });

  test("lets a later text size replace an earlier one", () => {
    expect(cn("text-body text-fg", "text-label")).toBe("text-fg text-label");
  });
});
