import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  ageInDays,
  dateFile,
  mapWithConcurrency,
  readHeadSha,
} from "../../src/services/contextScan/gitDate.ts";
import { daysAgoIso, type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

let fixture: Fixture;
afterEach(() => fixture.dispose());

describe("dateFile", () => {
  it("uses the last commit that touched the file, not the checkout time", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "v1");
    fixture.commit("old", 200);
    fixture.write("other.md", "later");
    fixture.commit("newer", 5);
    const head = await readHeadSha(fixture.dir);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      inGit: head !== undefined,
    });
    expect(date.lastModifiedIso).toBe(daysAgoIso(200));
    expect(date.lastCommitSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("falls back to the file mtime for an untracked file in a git checkout", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("README.md", "x");
    fixture.commit("init", 10);
    fixture.write("AGENTS.md", "untracked");
    const mtimeMs = NOW_MS - 3 * 86_400_000;
    const date = await dateFile({ cwd: fixture.dir, relPath: "AGENTS.md", mtimeMs, inGit: true });
    expect(date).toEqual({ lastModifiedIso: new Date(mtimeMs).toISOString() });
  });

  it("falls back to the file mtime outside a git checkout", async () => {
    fixture = makeFixture({ git: false });
    expect(await readHeadSha(fixture.dir)).toBeUndefined();
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      inGit: false,
    });
    expect(date).toEqual({ lastModifiedIso: new Date(NOW_MS).toISOString() });
  });

  it("passes the path as one argument, so shell syntax in a name does nothing", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("README.md", "x");
    fixture.commit("init", 1);
    const marker = NodePath.join(fixture.dir, "pwned");
    const relPath = `a; touch ${marker}; $(touch ${marker}).md`;
    await dateFile({ cwd: fixture.dir, relPath, mtimeMs: NOW_MS, inGit: true });
    expect(NodeFS.existsSync(marker)).toBe(false);
  });
});

describe("ageInDays", () => {
  it("floors whole days and never goes negative", () => {
    expect(ageInDays(daysAgoIso(91), NOW_MS)).toBe(91);
    expect(ageInDays(new Date(NOW_MS - 86_399_000).toISOString(), NOW_MS)).toBe(0);
    expect(ageInDays(new Date(NOW_MS + 86_400_000).toISOString(), NOW_MS)).toBe(0);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps result order and never exceeds the limit", async () => {
    let running = 0;
    let peak = 0;
    const results = await mapWithConcurrency([5, 1, 4, 2, 3, 6], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await Bun.sleep(n);
      running -= 1;
      return n * 10;
    });
    expect(results).toEqual([50, 10, 40, 20, 30, 60]);
    expect(peak).toBe(2);
  });

  it("returns an empty list for no items", async () => {
    expect(await mapWithConcurrency([], 8, async () => 1)).toEqual([]);
  });
});
