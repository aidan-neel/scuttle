import { describe, expect, test } from "bun:test";
import { cn, RADII, TEXT_SIZES } from "../../src/lib/utils.ts";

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

  test("knows every corner radius the stylesheet defines", () => {
    const defined = [...css.matchAll(/^\s*--radius-([a-z]+):/gm)].map((match) => match[1] ?? "");
    expect([...RADII].sort()).toEqual(defined.sort());
  });

  test("lets a later corner radius replace a named one", () => {
    expect(cn("rounded-control", "rounded-[0.6875rem]")).toBe("rounded-[0.6875rem]");
  });

  test("merges a single class string that holds a conflict", () => {
    expect(cn("px-2 px-4")).toBe("px-4");
  });

  test("skips empty and false arguments without merging", () => {
    expect(cn()).toBe("");
    expect(cn("")).toBe("");
    expect(cn(false, undefined, "")).toBe("");
    expect(cn("p-2", false, undefined)).toBe("p-2");
  });

  test("answers repeated calls from the cache with the same conflict-free result", () => {
    const base = "flex items-center px-2 text-body";
    expect(cn(base, "px-4")).toBe("flex items-center text-body px-4");
    expect(cn(base, "px-4")).toBe("flex items-center text-body px-4");
    expect(cn(base, "px-1", "text-label")).toBe("flex items-center px-1 text-label");
    expect(cn(base, "px-1", "text-label")).toBe("flex items-center px-1 text-label");
  });

  test("still merges non-string arguments", () => {
    expect(cn("p-2", ["px-3", null, false])).toBe("p-2 px-3");
    expect(cn("p-2", { hidden: true, flex: false })).toBe("p-2 hidden");
  });
});
