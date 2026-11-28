import { describe, expect, test } from "bun:test";
import {
  dicebearIdenticonUrl,
  IDENTICON_GRID,
  identicon,
  identiconFallbackSvg,
  localIdenticonPath,
} from "../src/identicon.ts";

describe("identicon", () => {
  test("returns the same identicon for the same name", () => {
    expect(identicon("scuttle")).toEqual(identicon("scuttle"));
  });

  test("matches the colors of the chosen design for known projects", () => {
    expect(identicon("scuttle")).toMatchObject({ background: "#22381e", foreground: "#8dda80" });
    expect(identicon("recoder")).toMatchObject({ background: "#38231e", foreground: "#da9380" });
    expect(identicon("sivir-ui")).toMatchObject({ background: "#1e3834", foreground: "#80dacc" });
  });

  test("gives different project names different colors", () => {
    const names = ["scuttle", "recoder", "sivir-ui"];
    const colors = new Set(names.map((name) => identicon(name).foreground));
    expect(colors.size).toBe(names.length);
  });

  test("mirrors every row left to right", () => {
    for (const name of ["scuttle", "recoder", "sivir-ui", "a"]) {
      const { cells } = identicon(name);
      expect(cells).toHaveLength(IDENTICON_GRID);
      for (const row of cells) {
        expect(row).toEqual([...row].reverse());
      }
    }
  });

  test("returns the same cached identicon reference for repeated calls", () => {
    const first = identicon("scuttle");
    const second = identicon("scuttle");
    expect(second).toBe(first);
  });

  test("evicts oldest entries once cache exceeds bound without changing output", () => {
    const baseline = identicon("cache-eviction-seed");
    for (let i = 0; i < 600; i += 1) {
      identicon(`cache-fill-${i}`);
    }
    expect(identicon("cache-eviction-seed")).toEqual(baseline);
  });

  test("builds DiceBear upstream URLs, local cache paths, and fallback SVGs", () => {
    expect(dicebearIdenticonUrl("my repo", "identicon")).toBe(
      "https://api.dicebear.com/10.x/identicon/svg?seed=my%20repo&scale=0.72",
    );
    expect(dicebearIdenticonUrl("my repo", "bottts-neutral")).toBe(
      "https://api.dicebear.com/10.x/bottts-neutral/svg?seed=my%20repo",
    );
    expect(localIdenticonPath("my repo", "shapes")).toBe("/api/identicons/shapes?seed=my%20repo");
    const svg = identiconFallbackSvg("scuttle");
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("<path d=");
  });
});
