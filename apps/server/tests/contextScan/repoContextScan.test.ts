import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  clearRepoContextCache,
  peekRepoContext,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import { daysAgoIso, type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

let fixture: Fixture;
beforeEach(clearRepoContextCache);
afterEach(() => fixture.dispose());

const scan = (options?: { readonly force?: boolean; readonly nowMs?: number }) =>
  scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true, ...options }).then((s) => s.scan);

const CURSOR_RULE = [
  "---",
  "description: TypeScript conventions",
  "globs: **/*.ts, **/*.tsx",
  "alwaysApply: false",
  "---",
  "Prefer type aliases.",
].join("\n");

const SKILL = ["---", "name: Deploy", "description: Ship the app", "---", "Steps."].join("\n");

const seedRepo = () => {
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", "# Root rules\nBe careful.");
  fixture.write("packages/api/AGENTS.md", "# API rules");
  fixture.write(".cursor/rules/ts.mdc", CURSOR_RULE);
  fixture.write(".capy/rules/api.md", "---\nalwaysApply: true\n---\nAlways on.");
  fixture.write(".agents/skills/deploy/SKILL.md", SKILL);
  fixture.write(
    ".claude/skills/review/SKILL.md",
    "---\nname: Review\ndescription: Review code\n---\nGo.",
  );
  return fixture.commit("seed", 120);
};

describe("scanRepoContext in a git checkout", () => {
  it("dates every rule and skill from its commit and marks old ones stale", async () => {
    const head = seedRepo();
    fixture.write("packages/api/AGENTS.md", "# API rules v2");
    fixture.commit("touch api", 10);
    const result = await scan();
    expect(result.headSha).not.toBe(head);
    const byPath = new Map(result.rules.map((rule) => [rule.relPath, rule]));
    expect(byPath.get("AGENTS.md")).toMatchObject({
      kind: "agents_md",
      scopeDir: "",
      lastModifiedIso: daysAgoIso(120),
      ageDays: 120,
      stale: true,
    });
    expect(byPath.get("AGENTS.md")?.lastCommitSha).toBe(head);
    expect(byPath.get("packages/api/AGENTS.md")).toMatchObject({
      scopeDir: "packages/api",
      ageDays: 10,
      stale: false,
    });
    expect(result.skills.map((s) => [s.id, s.name, s.description, s.stale])).toEqual([
      ["deploy", "Deploy", "Ship the app", true],
      ["review", "Review", "Review code", true],
    ]);
  });

  it("reads cursor frontmatter globs and description, and capy alwaysApply", async () => {
    seedRepo();
    const result = await scan();
    const cursor = result.rules.find((rule) => rule.kind === "cursor_rule");
    expect(cursor).toMatchObject({
      description: "TypeScript conventions",
      globs: ["**/*.ts", "**/*.tsx"],
      alwaysApply: false,
    });
    expect(result.rules.find((rule) => rule.kind === "capy_rule")?.alwaysApply).toBe(true);
    expect(result.totalRuleTokens).toBe(result.rules.reduce((n, r) => n + r.tokenEstimate, 0));
    expect(result.totalSkillIndexTokens).toBeGreaterThan(0);
  });

  it("keeps the fingerprint across time and changes it when rule content changes", async () => {
    seedRepo();
    const first = await scan();
    const later = await scan({ nowMs: NOW_MS + 30 * 86_400_000 });
    expect(later.fingerprint).toBe(first.fingerprint);
    expect(later.rules[0]?.ageDays).toBe(first.rules[0]!.ageDays + 30);

    fixture.write("AGENTS.md", "# Root rules\nBe very careful.");
    const edited = await scan();
    expect(edited.fingerprint).not.toBe(first.fingerprint);
  });

  it("serves a repeat scan from the cache and rebuilds when a file changes", async () => {
    seedRepo();
    const first = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    expect(peekRepoContext({ cwd: fixture.dir })).toBe(first);
    expect(await scanRepoContext(fixture.dir, { nowMs: NOW_MS + 1_000 })).toBe(first);

    const unchanged = await scanRepoContext(fixture.dir, { nowMs: NOW_MS + 60_000 });
    expect(unchanged).toBe(first);

    fixture.write("AGENTS.md", "# Root rules\nChanged and longer.");
    const rebuilt = await scanRepoContext(fixture.dir, { nowMs: NOW_MS + 120_000 });
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.scan.fingerprint).not.toBe(first.scan.fingerprint);
  });

  it("rebuilds when HEAD moves", async () => {
    seedRepo();
    const first = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    fixture.write("notes.txt", "unrelated");
    const head = fixture.commit("unrelated commit", 1);
    const second = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    expect(second).not.toBe(first);
    expect(second.scan.headSha).toBe(head);
    expect(second.scan.fingerprint).toBe(first.scan.fingerprint);
  });

  it("shares one scan between concurrent callers", async () => {
    seedRepo();
    const [a, b] = await Promise.all([
      scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true }),
      scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true }),
    ]);
    expect(a).toBe(b);
  });

  it("keeps leading text of rule files for inlining and flags truncation", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "x".repeat(20_000));
    fixture.commit("big", 1);
    const snapshot = await scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });
    const body = snapshot.bodies.get("AGENTS.md");
    expect(body?.text.length).toBe(8_000);
    expect(body?.truncated).toBe(true);
  });
});

describe("scanRepoContext outside git", () => {
  it("dates files from their mtime and reports no HEAD", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("AGENTS.md", "plain checkout");
    const mtime = new Date(NOW_MS - 100 * 86_400_000);
    NodeFS.utimesSync(NodePath.join(fixture.dir, "AGENTS.md"), mtime, mtime);
    const result = await scan();
    expect(result.headSha).toBeUndefined();
    expect(result.rules[0]).toMatchObject({
      relPath: "AGENTS.md",
      lastModifiedIso: mtime.toISOString(),
      ageDays: 100,
      stale: true,
    });
    expect(result.rules[0]?.lastCommitSha).toBeUndefined();
  });

  it("returns an empty scan for a checkout with no context files", async () => {
    fixture = makeFixture({ git: false });
    const result = await scan();
    expect(result.rules).toEqual([]);
    expect(result.skills).toEqual([]);
    expect(result.totalRuleTokens).toBe(0);
  });
});
