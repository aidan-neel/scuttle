import { describe, expect, test } from "bun:test";
import { cn, RADII, SHADOWS, TEXT_SIZES } from "../../src/lib/utils.ts";

const stylesheet = (name: string) => Bun.file(new URL(`../../src/${name}`, import.meta.url)).text();
const css = `${await stylesheet("index.css")}\n${await stylesheet("captains.css")}`;
const shadowUtilities = [
  ...`${css}\n${await stylesheet("themes.css")}`.matchAll(/@utility shadow-([a-z-]+)/g),
].map((match) => match[1] ?? "");

const themeNames = (prefix: string) =>
  [...css.matchAll(new RegExp(`^\\s*--${prefix}-([a-z]+(?:-[a-z]+)*):`, "gm"))].map(
    (match) => match[1] ?? "",
  );

describe("cn", () => {
  test("knows every text size the stylesheet defines", () => {
    expect([...TEXT_SIZES].sort()).toEqual(themeNames("text").sort());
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
    expect([...RADII].sort()).toEqual(themeNames("radius").sort());
  });

  test("lets a later corner radius replace a named one", () => {
    expect(cn("rounded-control", "rounded-[0.6875rem]")).toBe("rounded-[0.6875rem]");
  });

  test("knows every shadow the stylesheets define", () => {
    expect([...SHADOWS].sort()).toEqual(shadowUtilities.sort());
  });

  test("lets a later shadow replace a named one", () => {
    expect(cn("bg-panel shadow-raised", "shadow-none")).toBe("bg-panel shadow-none");
    expect(cn("shadow-raised", "focus-visible:shadow-focus")).toBe(
      "shadow-raised focus-visible:shadow-focus",
    );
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
