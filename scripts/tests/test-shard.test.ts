import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  batchTestFiles,
  defaultParallel,
  discoverTestFiles,
  isExcludedTestPath,
  parseShard,
  parseShardArgs,
  selectShard,
} from "../test-shard.ts";

const dirs: string[] = [];

const repoWith = (paths: ReadonlyArray<string>) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-test-shard-"));
  dirs.push(dir);

  for (const path of paths) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, path), "");
  }

  return dir;
};

const FILES = [
  "apps/server/tests/a.test.ts",
  "apps/server/tests/b.test.ts",
  "apps/server/tests/c.test.ts",
  "apps/server/tests/d.test.ts",
  "apps/web/tests/a.test.tsx",
  "apps/web/tests/b.test.tsx",
  "apps/web/tests/c.test.tsx",
  "apps/web/tests/d.test.tsx",
  "packages/shared/tests/a.test.ts",
  "scripts/tests/a.test.ts",
];

afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

describe("parseShard", () => {
  it("parses a 1-based index over a total", () => {
    expect(parseShard("1/4")).toEqual({ index: 1, total: 4 });
    expect(parseShard("4/4")).toEqual({ index: 4, total: 4 });
  });

  it.each(["0/4", "5/4", "1/0", "a/b", "1-4", "", "1/4/2", "-1/4"])(
    "rejects the invalid shard %p",
    (value) => {
      expect(() => parseShard(value)).toThrow(/--shard <index>\/<total>/);
    },
  );
});

describe("parseShardArgs", () => {
  it("runs every file with auto-tuned workers when given no flags", () => {
    expect(parseShardArgs([], 12)).toEqual({ shard: null, parallel: 8, list: false });
  });

  it("accepts space and equals forms for --shard and --parallel", () => {
    expect(parseShardArgs(["--shard", "2/3", "--parallel", "6", "--list"], 12)).toEqual({
      shard: { index: 2, total: 3 },
      parallel: 6,
      list: true,
    });
    expect(parseShardArgs(["--shard=3/3", "--parallel=2"], 12)).toEqual({
      shard: { index: 3, total: 3 },
      parallel: 2,
      list: false,
    });
  });

  it("rejects unknown flags and non-positive worker counts", () => {
    expect(() => parseShardArgs(["--bogus"])).toThrow(/Unknown argument "--bogus"/);
    expect(() => parseShardArgs(["--parallel", "0"])).toThrow(/positive integer/);
    expect(() => parseShardArgs(["--parallel"])).toThrow(/positive integer/);
    expect(() => parseShardArgs(["--shard"])).toThrow(/Invalid shard/);
  });
});

describe("defaultParallel", () => {
  it("clamps the CPU count between 4 and 8 workers", () => {
    expect(defaultParallel(1)).toBe(4);
    expect(defaultParallel(6)).toBe(6);
    expect(defaultParallel(32)).toBe(8);
  });
});

describe("selectShard", () => {
  it("returns every file sorted when no shard is given", () => {
    expect(selectShard([...FILES].reverse(), null)).toEqual(FILES);
  });

  it("deals sorted files round-robin so each directory spreads across shards", () => {
    expect(selectShard(FILES, { index: 1, total: 4 })).toEqual([
      "apps/server/tests/a.test.ts",
      "apps/web/tests/a.test.tsx",
      "packages/shared/tests/a.test.ts",
    ]);
    expect(selectShard(FILES, { index: 2, total: 4 })).toEqual([
      "apps/server/tests/b.test.ts",
      "apps/web/tests/b.test.tsx",
      "scripts/tests/a.test.ts",
    ]);
  });

  it.each([1, 2, 3, 4, 7, 10, 13])("covers every file exactly once across %p shards", (total) => {
    const shards = Array.from({ length: total }, (_, i) =>
      selectShard([...FILES].reverse(), { index: i + 1, total }),
    );
    const assigned = shards.flat();
    const sizes = shards.map((shard) => shard.length);

    expect(assigned.toSorted()).toEqual(FILES);
    expect(new Set(assigned).size).toBe(assigned.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });
});

describe("discoverTestFiles", () => {
  it("finds .test.ts and .test.tsx files under the test roots only", () => {
    const dir = repoWith([
      ...FILES,
      "apps/cli/tests/cli.test.ts",
      "apps/web/src/helper.ts",
      "apps/web/tests/fixture.test.json",
      "apps/other/tests/skip.test.ts",
      "scripts/e2e/skip.test.ts",
    ]);

    expect(discoverTestFiles(dir)).toEqual(["apps/cli/tests/cli.test.ts", ...FILES].toSorted());
  });

  it("excludes src-tauri, node_modules, and dist", () => {
    const dir = repoWith([
      "apps/desktop/tests/keep.test.ts",
      "apps/desktop/src-tauri/tests/skip.test.ts",
      "apps/web/node_modules/pkg/skip.test.ts",
      "packages/shared/dist/skip.test.ts",
    ]);

    expect(discoverTestFiles(dir)).toEqual(["apps/desktop/tests/keep.test.ts"]);
  });

  it("returns nothing when no test root exists", () => {
    expect(discoverTestFiles(repoWith(["README.md"]))).toEqual([]);
  });
});

describe("batchTestFiles", () => {
  it("counts quoting, prefixes and separators without dropping files at a boundary", () => {
    expect(batchTestFiles(["a b", "c", "d"], 14)).toEqual([["a b", "c"], ["d"]]);
    expect(batchTestFiles([], 14)).toEqual([]);
  });
});

describe("isExcludedTestPath", () => {
  it("matches excluded directories as whole path segments", () => {
    expect(isExcludedTestPath("apps/desktop/src-tauri/x.test.ts")).toBe(true);
    expect(isExcludedTestPath("packages/a/node_modules/x.test.ts")).toBe(true);
    expect(isExcludedTestPath("packages/a/dist/x.test.ts")).toBe(true);
    expect(isExcludedTestPath("packages/a/tests/distance.test.ts")).toBe(false);
    expect(isExcludedTestPath("apps/desktop/tests/src-tauri.test.ts")).toBe(false);
  });
});
