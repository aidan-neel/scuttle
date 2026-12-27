import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { ProviderKind } from "@scuttle/contracts";
import {
  formatRepoContext,
  INLINE_FILE_CHARS,
  REPO_CONTEXT_MAX_CHARS,
  toScuttleSkills,
} from "../../src/services/contextScan/formatRepoContext.ts";
import {
  clearRepoContextCache,
  scanRepoContext,
} from "../../src/services/contextScan/RepoContextScanService.ts";
import type { RepoContextSnapshot } from "../../src/services/contextScan/snapshot.ts";
import { type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

let fixture: Fixture;
beforeEach(clearRepoContextCache);
afterEach(() => fixture.dispose());

const scan = (): Promise<RepoContextSnapshot> =>
  scanRepoContext(fixture.dir, { nowMs: NOW_MS, force: true });

const rulesSection = (snapshot: RepoContextSnapshot, kind: ProviderKind): string =>
  formatRepoContext(snapshot, kind).find((s) => s.startsWith("<scuttle_repo_rules>")) ?? "";

const seed = (daysAgo = 5) => {
  fixture = makeFixture({ git: true });
  fixture.write("AGENTS.md", "AGENTS-BODY: use bun.");
  fixture.write("CLAUDE.md", "CLAUDE-BODY: be terse.");
  fixture.write("packages/api/AGENTS.md", "NESTED-BODY: api only.");
  fixture.write(
    ".cursor/rules/ts.mdc",
    "---\ndescription: TS style\nglobs: **/*.ts\nalwaysApply: false\n---\nCURSOR-BODY",
  );
  fixture.write(".capy/rules/always.md", "---\nalwaysApply: true\n---\nALWAYS-BODY");
  fixture.write(
    ".agents/skills/deploy/SKILL.md",
    "---\nname: Deploy\ndescription: Ship it\n---\nx",
  );
  fixture.commit("seed", daysAgo);
};

describe("formatRepoContext inlining", () => {
  it("does not inline CLAUDE.md for claude but inlines AGENTS.md and always-apply rules", async () => {
    seed();
    const text = rulesSection(await scan(), "claude");
    expect(text).not.toContain("CLAUDE-BODY");
    expect(text).toContain("AGENTS-BODY");
    expect(text).toContain("ALWAYS-BODY");
    expect(text).not.toContain("CURSOR-BODY");
    expect(text).not.toContain("NESTED-BODY");
  });

  it.each(["@AGENTS.md\n", "# Rules\n\n@./AGENTS.md\n\nBe terse.\n"])(
    "does not repeat AGENTS.md for claude when CLAUDE.md imports it: %j",
    async (claudeMd) => {
      fixture = makeFixture({ git: true });
      fixture.write("AGENTS.md", "AGENTS-BODY");
      fixture.write("CLAUDE.md", claudeMd);
      fixture.commit("import", 1);

      const snapshot = await scan();

      expect(rulesSection(snapshot, "claude")).not.toContain("AGENTS-BODY");
      expect(rulesSection(snapshot, "claude")).toMatch(/- AGENTS\.md[^\n]*auto-loaded/);
      expect(rulesSection(snapshot, "antigravity")).toContain("AGENTS-BODY");
    },
  );

  it.each([
    "See AGENTS.md for the rules.\n",
    "Rules: `@AGENTS.md`\n",
    "```\n@AGENTS.md\n```\n",
    "<!--\n@AGENTS.md\n-->\n",
    "@docs/AGENTS.md\n",
  ])(
    "still inlines AGENTS.md for claude when CLAUDE.md does not import it: %j",
    async (claudeMd) => {
      fixture = makeFixture({ git: true });
      fixture.write("AGENTS.md", "AGENTS-BODY");
      fixture.write("CLAUDE.md", claudeMd);
      fixture.commit("no import", 1);

      expect(rulesSection(await scan(), "claude")).toContain("AGENTS-BODY");
    },
  );

  it("does not inline AGENTS.md for codex but inlines CLAUDE.md", async () => {
    seed();
    const text = rulesSection(await scan(), "codex");
    expect(text).not.toContain("AGENTS-BODY");
    expect(text).toContain("CLAUDE-BODY");
  });

  it.each(["antigravity", "muse"] as const)("inlines both root files for %s", async (kind) => {
    seed();
    const text = rulesSection(await scan(), kind);
    expect(text).toContain("AGENTS-BODY");
    expect(text).toContain("CLAUDE-BODY");
  });

  it("suppresses AGENTS.md for opencode but still inlines CLAUDE.md when both exist", async () => {
    seed();
    const text = rulesSection(await scan(), "opencode");
    expect(text).not.toContain("AGENTS-BODY");
    expect(text).toContain("CLAUDE-BODY");
    expect(text).toContain("ALWAYS-BODY");
  });

  it("suppresses CLAUDE.md for opencode only when AGENTS.md is absent", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("CLAUDE.md", "CLAUDE-ONLY-BODY");
    fixture.commit("claude only", 1);
    expect(rulesSection(await scan(), "opencode")).not.toContain("CLAUDE-ONLY-BODY");
  });

  it("inlines identical root files once", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "SAME-BODY");
    fixture.write("CLAUDE.md", "SAME-BODY");
    fixture.commit("dup", 1);
    const text = rulesSection(await scan(), "antigravity");
    expect(text.split("SAME-BODY").length - 1).toBe(1);
  });

  it("caps each inlined file and the inlined total", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", `A${"a".repeat(INLINE_FILE_CHARS * 2)}`);
    fixture.write("CLAUDE.md", `C${"c".repeat(INLINE_FILE_CHARS * 2)}`);
    fixture.write(
      ".capy/rules/one.md",
      `---\nalwaysApply: true\n---\n${"1".repeat(INLINE_FILE_CHARS)}`,
    );
    fixture.write(
      ".capy/rules/two.md",
      `---\nalwaysApply: true\n---\n${"2".repeat(INLINE_FILE_CHARS)}`,
    );
    fixture.commit("big", 1);
    const text = rulesSection(await scan(), "antigravity");
    const inlined = text.slice(0, text.indexOf("Manifest:"));
    expect(text.length).toBeLessThanOrEqual(REPO_CONTEXT_MAX_CHARS);
    expect(inlined).toContain("[truncated, read AGENTS.md for the rest]");
    expect(inlined.match(/a{100,}/)![0].length).toBeLessThanOrEqual(INLINE_FILE_CHARS);
  });
});

describe("formatRepoContext manifest", () => {
  it("lists every rule with scope, globs, dates, and the auto-loaded marker", async () => {
    seed(120);
    const text = rulesSection(await scan(), "claude");
    const manifest = text.slice(text.indexOf("Manifest:"));
    expect(manifest).toMatch(
      /- CLAUDE\.md \[claude_md\] scope=\. modified \d{4}-\d{2}-\d{2} \[STALE\] \[auto-loaded by harness\]/,
    );
    expect(manifest).not.toMatch(/- AGENTS\.md[^\n]*auto-loaded/);
    expect(manifest).toContain("packages/api/AGENTS.md [agents_md] scope=packages/api");
    expect(manifest).toContain(".cursor/rules/ts.mdc [cursor_rule] scope=. globs=**/*.ts");
    expect(manifest).toContain("- TS style");
    expect(manifest).toContain(".capy/rules/always.md [capy_rule] scope=. alwaysApply");
  });

  it("does not mark fresh rules stale", async () => {
    seed(3);
    const text = rulesSection(await scan(), "codex");
    const manifest = text.slice(text.indexOf("Manifest:"));
    expect(manifest).toMatch(/modified \d{4}-\d{2}-\d{2}(?! \[STALE\])/);
    expect(manifest).not.toContain("[STALE]");
  });

  it("emits a git-dated skill index", async () => {
    seed(120);
    const sections = formatRepoContext(await scan(), "claude");
    const skills = sections.find((s) => s.startsWith("<scuttle_repo_skills>"))!;
    expect(skills).toMatch(
      /- deploy: Deploy - Ship it \(\.agents\/skills\/deploy\/SKILL\.md, modified \d{4}-\d{2}-\d{2} \[STALE\]\)/,
    );
  });

  it("emits nothing for a scan with no files or no scan", async () => {
    fixture = makeFixture({ git: false });
    expect(formatRepoContext(await scan(), "claude")).toEqual([]);
    expect(formatRepoContext(undefined, "claude")).toEqual([]);
  });
});

describe("repo skills as invocable skills", () => {
  it("maps repo skills to the /repo: namespace, never /scuttle:", async () => {
    seed();
    const repo = toScuttleSkills((await scan()).scan.skills);
    expect(repo[0]).toMatchObject({
      id: "deploy",
      command: "/repo:deploy",
      source: "repo",
      hidden: false,
    });
  });
});
