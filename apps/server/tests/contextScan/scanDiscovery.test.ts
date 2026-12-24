import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  discoverRepoContext,
  MAX_SCAN_DEPTH,
} from "../../src/services/contextScan/scanDiscovery.ts";
import { type Fixture, makeFixture } from "./repoFixture.ts";
import { CAN_LINK_FILES, linkDir } from "../support/platform.ts";

let fixture: Fixture;
afterEach(() => fixture.dispose());

const relPaths = async () => {
  const found = await discoverRepoContext(fixture.dir);
  return {
    rules: found.rules.map((rule) => `${rule.kind}:${rule.relPath}`),
    skills: found.skills.map((skill) => skill.relPath),
  };
};

describe("discoverRepoContext", () => {
  it("finds root and nested instruction files with their scope directories", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("AGENTS.md", "root");
    fixture.write("CLAUDE.md", "root claude");
    fixture.write("GEMINI.md", "root gemini");
    fixture.write("packages/api/AGENTS.md", "nested");
    const found = await discoverRepoContext(fixture.dir);
    expect(found.rules.map((r) => [r.relPath, r.kind, r.scopeDir])).toEqual([
      ["AGENTS.md", "agents_md", ""],
      ["CLAUDE.md", "claude_md", ""],
      ["GEMINI.md", "gemini_md", ""],
      ["packages/api/AGENTS.md", "agents_md", "packages/api"],
    ]);
  });

  it("finds cursor, capy, scuttle, and claude rule files, honoring each extension list", async () => {
    fixture = makeFixture({ git: false });
    fixture.write(".cursor/rules/ts.mdc", "a");
    fixture.write(".cursor/rules/style.md", "b");
    fixture.write(".cursor/rules/notes.txt", "ignored");
    fixture.write(".capy/rules/deep/api.md", "c");
    fixture.write(".capy/rules/skip.mdc", "ignored");
    fixture.write(".scuttle/rules/team.md", "d");
    fixture.write(".claude/rules/testing.md", "e");
    fixture.write("web/.cursor/rules/web.mdc", "f");
    const { rules } = await relPaths();
    expect(rules).toEqual([
      "cursor_rule:.cursor/rules/style.md",
      "cursor_rule:.cursor/rules/ts.mdc",
      "capy_rule:.capy/rules/deep/api.md",
      "scuttle_rule:.scuttle/rules/team.md",
      "claude_rule:.claude/rules/testing.md",
      "cursor_rule:web/.cursor/rules/web.mdc",
    ]);
  });

  it("finds skills in the agents, claude, and scuttle skill directories", async () => {
    fixture = makeFixture({ git: false });
    fixture.write(".agents/skills/deploy/SKILL.md", "x");
    fixture.write(".claude/skills/review/SKILL.md", "x");
    fixture.write(".scuttle/skills/triage/SKILL.md", "x");
    fixture.write(".agents/skills/empty/README.md", "no skill file");
    const { skills } = await relPaths();
    expect(skills).toEqual([
      ".agents/skills/deploy/SKILL.md",
      ".claude/skills/review/SKILL.md",
      ".scuttle/skills/triage/SKILL.md",
    ]);
  });

  it("skips vendored, build, and dot directories", async () => {
    fixture = makeFixture({ git: false });
    for (const dir of [
      "node_modules/pkg",
      "target",
      "dist",
      ".next",
      ".turbo",
      "vendor/lib",
      ".git",
    ]) {
      fixture.write(`${dir}/AGENTS.md`, "skipped");
    }
    fixture.write(".hidden/AGENTS.md", "skipped");
    fixture.write("src/AGENTS.md", "kept");
    expect((await relPaths()).rules).toEqual(["agents_md:src/AGENTS.md"]);
  });

  it("stops descending past the depth limit", async () => {
    fixture = makeFixture({ git: false });
    const within = Array.from({ length: MAX_SCAN_DEPTH }, (_, i) => `d${i}`).join("/");
    const beyond = `${within}/d-too-deep`;
    fixture.write(`${within}/AGENTS.md`, "reachable");
    fixture.write(`${beyond}/AGENTS.md`, "unreachable");
    expect((await relPaths()).rules).toEqual([`agents_md:${within}/AGENTS.md`]);
  });

  it.skipIf(!CAN_LINK_FILES)("ignores symlinked rule files", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("real.md", "outside the rule dirs");
    NodeFS.mkdirSync(NodePath.join(fixture.dir, ".claude/rules"), { recursive: true });
    NodeFS.symlinkSync("../../real.md", NodePath.join(fixture.dir, ".claude/rules/link.md"));
    expect(await relPaths()).toEqual({ rules: [], skills: [] });
  });

  it("ignores symlinked skill directories", async () => {
    fixture = makeFixture({ git: false });
    fixture.write("shared/SKILL.md", "x");
    NodeFS.mkdirSync(NodePath.join(fixture.dir, ".agents/skills"), { recursive: true });
    linkDir("../../shared", NodePath.join(fixture.dir, ".agents/skills/linked"));
    expect(await relPaths()).toEqual({ rules: [], skills: [] });
  });

  it("returns nothing for a missing directory", async () => {
    fixture = makeFixture({ git: false });
    const found = await discoverRepoContext(NodePath.join(fixture.dir, "missing"));
    expect(found).toEqual({ rules: [], skills: [] });
  });
});
