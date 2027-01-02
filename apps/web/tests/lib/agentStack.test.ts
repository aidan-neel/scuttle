import { describe, expect, test } from "bun:test";
import {
  conflictPrompt,
  harnessNeedsAttention,
  standardsLabel,
  syncedHarnesses,
} from "../../src/components/skills/sync/syncStatus.ts";
import { editedDraft } from "../../src/components/skills/instructions/documents.ts";
import { checkIntervalLabel, repositoryLabel } from "../../src/lib/externalSkills.ts";
import { skillEditPrompt } from "../../src/lib/skillPrompts.ts";
import { parseStackSearch } from "../../src/lib/stackView.ts";
import { makeHarness, makeSkill } from "../support/agentStackFixtures.ts";

describe("stack view links", () => {
  test("keeps known views and treats everything else as the Skills view", () => {
    expect(parseStackSearch({ view: "instructions" })).toEqual({ view: "instructions" });
    expect(parseStackSearch({ view: "skills" })).toEqual({});
    expect(parseStackSearch({ view: "nope" })).toEqual({});
    expect(parseStackSearch({ view: ["sync"] })).toEqual({});
    expect(parseStackSearch({})).toEqual({});
  });
});

describe("external skill labels", () => {
  test.each([
    ["https://github.com/acme/notes.git", "acme/notes"],
    ["https://gitlab.com/acme/notes", "gitlab.com/acme/notes"],
    ["git@example.com:acme/notes.git", "example.com/acme/notes"],
    ["/srv/git/notes", "notes"],
    ["C:\\repos\\notes\\", "notes"],
  ])("shortens %s to %s", (url, label) => {
    expect(repositoryLabel(url)).toBe(label);
  });

  test.each([
    [1, "Every hour"],
    [6, "Every 6 hours"],
    [24, "Every day"],
    [168, "Every week"],
    [720, "Every 30 days"],
  ])("names a check interval of %i hours %s", (hours, label) => {
    expect(checkIntervalLabel(hours)).toBe(label);
  });
});

describe("skill edit prompts", () => {
  test("names the skill and the requested change", () => {
    const prompt = skillEditPrompt(makeSkill("notes"), "  Add an example ", "/data/skills");

    expect(prompt).toBe("Edit /scuttle:notes (/skills/notes/SKILL.md). Add an example");
  });

  test("tells the agent to copy a Git skill instead of editing its checkout", () => {
    const skill = makeSkill("notes", { source: "external", path: "/external/notes/SKILL.md" });

    const prompt = skillEditPrompt(skill, "Add an example", "/data/skills");

    expect(prompt).toContain("Copy its folder (/external/notes), without .git, to /data/skills");
  });

  test("keeps the agent's installed skill intact when editing a personal copy", () => {
    const skill = makeSkill("notes", {
      source: "personal",
      importedFromAgent: true,
      path: "C:\\astack\\notes\\SKILL.md",
    });
    const prompt = skillEditPrompt(skill, "Add an example", "/data/skills");
    expect(prompt).toContain("Leave the original skill at C:\\astack\\notes unchanged");
    expect(prompt).toContain("/data/skills under the name notes");
    expect(prompt).toContain("Add an example");
  });
});

describe("instruction drafts", () => {
  test("remember the saved text they started from, and end once they match it again", () => {
    const draft = editedDraft(null, "saved", "saved and edited");
    expect(draft).toEqual({ source: "saved", value: "saved and edited" });

    expect(editedDraft(draft, "changed elsewhere", "mine")).toEqual({
      source: "saved",
      value: "mine",
    });
    expect(editedDraft(draft, "saved", "saved")).toBeNull();
  });
});

describe("harness status", () => {
  const conflicted = makeHarness("claude", "Claude Code", {
    standards: {
      kind: "conflict",
      path: "/home/me/.claude/CLAUDE.md",
      hasAstackBlock: true,
      detail: "The astack block markers are incomplete or repeated.",
    },
  });

  test("leaves out Scuttle itself, which never syncs to itself", () => {
    const harnesses = [makeHarness("scuttle", "Scuttle"), conflicted];

    expect(syncedHarnesses(harnesses).map(({ id }) => id)).toEqual(["claude"]);
  });

  test("does not count instructions that are off, or a missing harness, as a problem", () => {
    const missing = makeHarness("devin", "Devin", { status: "not-installed" });

    expect(harnessNeedsAttention(makeHarness("codex", "Codex"))).toBe(false);
    expect(harnessNeedsAttention(missing)).toBe(false);
    expect(standardsLabel(missing).text).toBe("");
    expect(harnessNeedsAttention(conflicted)).toBe(true);
  });

  test("asks an agent about the exact file and protects the user's text", () => {
    const prompt = conflictPrompt(conflicted);

    expect(prompt).toContain("Instructions in /home/me/.claude/CLAUDE.md: The astack block");
    expect(prompt).toContain("Keep my own text and any astack block exactly as they are");
    expect(conflictPrompt(makeHarness("codex", "Codex"))).toBeNull();
  });
});
