import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  clearRepoContextCache,
  MAX_CACHED_CHECKOUTS,
  peekRepoContext,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import { GIT_DATE_CONCURRENCY, readHeadSha } from "../../src/services/contextScan/gitDate.ts";
import { buildSnapshot, inspectCheckout } from "../../src/services/contextScan/repoContextScan.ts";
import { discoverRepoContext } from "../../src/services/contextScan/scanDiscovery.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";
import { removeDir } from "../support/removeDir.ts";

let fixture: Fixture;
beforeEach(clearRepoContextCache);
afterEach(() => fixture.dispose());

// The counting shim is a shell script named `git`. Windows only starts a `git.exe`.
const CAN_SHIM_GIT = process.platform !== "win32";

describe("one shared git pool", () => {
  const originalPath = process.env.PATH;
  let shimDir: string;
  afterEach(() => {
    process.env.PATH = originalPath;
    removeDir(shimDir);
  });

  const installCountingShim = () => {
    shimDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gitshim-"));
    const realGit = Bun.which("git")!;
    const script = [
      "#!/bin/sh",
      `d="${shimDir}"`,
      'touch "$d/run.$$"',
      'ls "$d" | grep -c "^run\\." >> "$d/peak.log"',
      "sleep 0.15",
      'rm -f "$d/run.$$"',
      `exec "${realGit}" "$@"`,
    ].join("\n");
    NodeFS.writeFileSync(NodePath.join(shimDir, "git"), script, { mode: 0o755 });
    process.env.PATH = `${shimDir}:${originalPath}`;
  };

  it.skipIf(!CAN_SHIM_GIT)(
    "never runs more than 8 git processes at once across rules and skills together",
    async () => {
      fixture = makeFixture({ git: true });
      for (let i = 0; i < 20; i += 1) {
        fixture.write(`.capy/rules/rule-${i}.md`, `rule ${i}`);
        fixture.write(`.agents/skills/skill-${i}/SKILL.md`, `---\nname: S${i}\n---\nx`);
      }
      fixture.commit("many", 3);
      installCountingShim();
      const headSha = await readHeadSha(fixture.dir);
      const { stated } = await inspectCheckout(fixture.dir, Date.now() + 60_000);
      NodeFS.writeFileSync(NodePath.join(shimDir, "peak.log"), "");
      await buildSnapshot({
        cwd: fixture.dir,
        headSha,
        stated,
        nowMs: NOW_MS,
        deadlineAtMs: Date.now() + 60_000,
      });
      const peaks = NodeFS.readFileSync(NodePath.join(shimDir, "peak.log"), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map(Number);
      expect(peaks).toHaveLength(40);
      expect(Math.max(...peaks)).toBeLessThanOrEqual(GIT_DATE_CONCURRENCY);
      expect(Math.max(...peaks)).toBeGreaterThan(2);
    },
  );
});

describe("shared git pool across scans", () => {
  const originalPath = process.env.PATH;
  let shimDir: string;
  const roots: Fixture[] = [];
  afterEach(() => {
    process.env.PATH = originalPath;
    removeDir(shimDir);
    for (const root of roots.splice(0)) root.dispose();
  });

  it.skipIf(!CAN_SHIM_GIT)(
    "never runs more than 8 git processes at once across two concurrent scans of different checkouts",
    async () => {
      for (let r = 0; r < 2; r += 1) {
        const root = makeFixture({ git: true });
        for (let i = 0; i < 12; i += 1) root.write(`.capy/rules/rule-${i}.md`, `rule ${r}-${i}`);
        root.commit("many", 3);
        roots.push(root);
      }
      shimDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gitshim-"));
      const script = [
        "#!/bin/sh",
        `d="${shimDir}"`,
        'touch "$d/run.$$"',
        'ls "$d" | grep -c "^run\\." >> "$d/peak.log"',
        "sleep 0.1",
        'rm -f "$d/run.$$"',
        `exec "${Bun.which("git")!}" "$@"`,
      ].join("\n");
      NodeFS.writeFileSync(NodePath.join(shimDir, "git"), script, { mode: 0o755 });
      process.env.PATH = `${shimDir}:${originalPath}`;
      await Promise.all(
        roots.map((root) => scanRepoContext(root.dir, { nowMs: NOW_MS, force: true })),
      );
      const peaks = NodeFS.readFileSync(NodePath.join(shimDir, "peak.log"), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map(Number);
      expect(peaks.length).toBeGreaterThan(20);
      expect(Math.max(...peaks)).toBeLessThanOrEqual(GIT_DATE_CONCURRENCY);
      expect(Math.max(...peaks)).toBeGreaterThan(4);
    },
  );
});

describe("scan deadline", () => {
  it("reads nothing and returns cleanly when the whole-scan deadline has already passed", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "rules");
    fixture.write(".agents/skills/deploy/SKILL.md", "---\nname: Deploy\n---\nx");
    fixture.commit("seed", 100);
    const headSha = await readHeadSha(fixture.dir);
    const { stated } = await inspectCheckout(fixture.dir, Date.now() + 60_000);
    const { scan } = await buildSnapshot({
      cwd: fixture.dir,
      headSha,
      stated,
      nowMs: Date.now(),
      deadlineAtMs: Date.now() - 1,
    });
    expect(scan.headSha).toBe(headSha);
    expect(scan.rules).toEqual([]);
    expect(scan.skills).toEqual([]);
  });

  it("stops discovery and stat at the deadline instead of walking the checkout", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("AGENTS.md", "rules");
    fixture.write(".agents/skills/deploy/SKILL.md", "---\nname: Deploy\n---\nx");
    const expired = await discoverRepoContext(fixture.dir, { deadlineAtMs: Date.now() - 1 });
    expect(expired).toEqual({ rules: [], skills: [] });
    const inspected = await inspectCheckout(fixture.dir, Date.now() - 1);
    expect(inspected.stated.rules).toEqual([]);
    expect(inspected.stated.skills).toEqual([]);
  });
});

describe("cache eviction", () => {
  const roots: Fixture[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) root.dispose();
  });

  it("keeps at most the newest 64 checkouts and refreshes recency on a read", async () => {
    fixture = makeFixture({ git: false });
    for (let i = 0; i < MAX_CACHED_CHECKOUTS; i += 1) {
      const root = makeFixture({ git: false });
      root.write("AGENTS.md", `rules ${i}`);
      roots.push(root);
    }
    const [oldest, secondOldest, ...rest] = roots.map((root) => root.dir);
    const scan = (dir: string) => scanRepoContext(dir, { nowMs: NOW_MS, force: true });
    await scan(oldest!);
    await scan(secondOldest!);
    await Promise.all(rest.map(scan));
    expect(peekRepoContext({ cwd: roots[0]!.dir })).toBeDefined();
    await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    expect(peekRepoContext({ cwd: roots[1]!.dir })).toBeUndefined();
    expect(peekRepoContext({ cwd: roots[0]!.dir })).toBeDefined();
    expect(peekRepoContext({ cwd: fixture.dir })).toBeDefined();
  });
});
