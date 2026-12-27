import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  inspectLocalHarnesses,
  syncLocalHarnesses,
} from "../../src/services/skills/harnessSync.ts";
import {
  buildSkillsInvocationReport,
  extractSkillInvocationEdges,
} from "../../src/services/skills/skillInvocations.ts";
import {
  applySkillsBundle,
  buildSkillsBundle,
  deletePersonalSkill,
  listLocalSkillEdits,
  writePersonalSkillFile,
} from "../../src/services/skills/skillsHubBundle.ts";
import { removeDir } from "../support/removeDir.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-skills-hub-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    removeDir(dir);
  }
});

const SAMPLE_SKILL = `---
name: control-ui
description: Verify UI changes in a real browser.
---

# Control UI

Run the app and capture evidence.
`;

describe("Central Skills Hub bundle & sync", () => {
  test("exports a deterministic bundle and detects local edits after sync", () => {
    const hubDir = makeTempDir();
    const clientDir = makeTempDir();

    const writeRes = writePersonalSkillFile(hubDir, "control-ui", "SKILL.md", SAMPLE_SKILL);
    expect(writeRes.ok).toBe(true);

    const bundle = buildSkillsBundle(hubDir, "central-hub", "2026-12-15T20:00:00.000Z");
    expect(bundle.skills).toHaveLength(1);
    expect(bundle.skills[0]?.id).toBe("control-ui");
    expect(bundle.revision).toHaveLength(7);

    const firstApply = applySkillsBundle(clientDir, bundle, {}, { force: false });
    expect(firstApply.added).toBe(1);
    expect(firstApply.updated).toBe(0);
    expect(firstApply.skippedConflicts).toEqual([]);
    expect(listLocalSkillEdits(clientDir, firstApply.nextSyncedHashes)).toEqual([]);

    // Local edit creates drift and protects the file on a normal sync
    const localEdit = writePersonalSkillFile(
      clientDir,
      "control-ui",
      "SKILL.md",
      `${SAMPLE_SKILL}\nLocal tweak.\n`,
    );
    expect(localEdit.ok).toBe(true);
    expect(listLocalSkillEdits(clientDir, firstApply.nextSyncedHashes)).toEqual(["control-ui"]);

    const updatedHubSkill = `${SAMPLE_SKILL}\nUpstream update.\n`;
    writePersonalSkillFile(hubDir, "control-ui", "SKILL.md", updatedHubSkill);
    const bundleV2 = buildSkillsBundle(hubDir, "central-hub", "2026-12-15T20:05:00.000Z");
    expect(bundleV2.revision).not.toBe(bundle.revision);

    const conflictApply = applySkillsBundle(clientDir, bundleV2, firstApply.nextSyncedHashes, {
      force: false,
    });
    expect(conflictApply.skippedConflicts).toEqual(["control-ui"]);
    expect(conflictApply.updated).toBe(0);

    // Force sync overwrites the local conflict cleanly
    const forceApply = applySkillsBundle(clientDir, bundleV2, firstApply.nextSyncedHashes, {
      force: true,
    });
    expect(forceApply.skippedConflicts).toEqual([]);
    expect(forceApply.updated).toBe(1);
    expect(listLocalSkillEdits(clientDir, forceApply.nextSyncedHashes)).toEqual([]);
  });

  test("rejects invalid skill IDs and path traversal writes and deletes personal skills safely", () => {
    const dir = makeTempDir();
    expect(writePersonalSkillFile(dir, "../escape", "SKILL.md", SAMPLE_SKILL).ok).toBe(false);
    expect(writePersonalSkillFile(dir, "valid-skill", "../evil.md", SAMPLE_SKILL).ok).toBe(false);
    expect(writePersonalSkillFile(dir, "valid-skill", "/abs.md", SAMPLE_SKILL).ok).toBe(false);
    expect(deletePersonalSkill(dir, "../escape").ok).toBe(false);

    expect(writePersonalSkillFile(dir, "temp-skill", "SKILL.md", SAMPLE_SKILL).ok).toBe(true);
    expect(deletePersonalSkill(dir, "temp-skill").ok).toBe(true);
    expect(deletePersonalSkill(dir, "temp-skill").ok).toBe(false);
  });

  test("detects installed local harnesses and symlinks canonical skills into them", () => {
    const homeDir = makeTempDir();
    const personalDir = NodePath.join(homeDir, ".scuttle", "skills");
    writePersonalSkillFile(personalDir, "control-ui", "SKILL.md", SAMPLE_SKILL);

    // Simulate Claude Code and Codex being installed
    NodeFS.mkdirSync(NodePath.join(homeDir, ".claude"), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(homeDir, ".codex"), { recursive: true });

    const before = inspectLocalHarnesses(personalDir, homeDir);
    const claudeBefore = before.find((h) => h.id === "claude");
    const codexBefore = before.find((h) => h.id === "codex");
    const cursorBefore = before.find((h) => h.id === "cursor");
    expect(claudeBefore?.status).toBe("behind");
    expect(codexBefore?.status).toBe("behind");
    expect(cursorBefore?.status).toBe("not-installed");

    const synced = syncLocalHarnesses(personalDir, homeDir);
    expect(synced.syncedCount).toBe(2);
    expect(synced.harnesses.find((h) => h.id === "claude")?.status).toBe("synced");
    expect(synced.harnesses.find((h) => h.id === "codex")?.status).toBe("synced");
    expect(synced.harnesses.find((h) => h.id === "claude")?.linkedCount).toBe(1);
  });

  test("extracts skill invocation graph edges and computes 14-day stats from turns", () => {
    const dir = makeTempDir();
    writePersonalSkillFile(
      dir,
      "full-send",
      "SKILL.md",
      "---\nname: full-send\ndescription: Ship end to end.\n---\nRun **tdd**, then `deslop`, then `/council`.\n",
    );
    writePersonalSkillFile(
      dir,
      "tdd",
      "SKILL.md",
      "---\nname: tdd\ndescription: Test first.\n---\nWrite a failing test.\n",
    );
    writePersonalSkillFile(
      dir,
      "deslop",
      "SKILL.md",
      "---\nname: deslop\ndescription: Clean diff.\n---\nStrip slop.\n",
    );
    writePersonalSkillFile(
      dir,
      "council",
      "SKILL.md",
      "---\nname: council\ndescription: Multi-vendor review.\n---\nScore the diff.\n",
    );

    const skills = ["full-send", "tdd", "deslop", "council"].map((id) => ({
      id,
      command: `/scuttle:${id}`,
      name: id,
      description: id,
      path: NodePath.join(dir, id, "SKILL.md"),
      source: "personal" as const,
      hidden: false,
    }));

    const edges = extractSkillInvocationEdges(skills);
    expect(edges).toEqual([
      { from: "full-send", to: "council" },
      { from: "full-send", to: "deslop" },
      { from: "full-send", to: "tdd" },
    ]);

    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE turns (
        user_message TEXT NOT NULL,
        started_at TEXT NOT NULL,
        duration_ms INTEGER
      );
    `);
    const now = new Date("2026-12-15T12:00:00.000Z");
    db.prepare("INSERT INTO turns (user_message, started_at, duration_ms) VALUES (?, ?, ?)").run(
      "/full-send ship the rate limiter",
      "2026-12-15T10:00:00.000Z",
      12000,
    );
    db.prepare("INSERT INTO turns (user_message, started_at, duration_ms) VALUES (?, ?, ?)").run(
      "Run /scuttle:council on this PR",
      "2026-12-14T15:00:00.000Z",
      8000,
    );

    const report = buildSkillsInvocationReport(db, skills, now);
    expect(report.totalInvocations).toBe(2);
    expect(report.activeSkillsCount).toBe(2);
    expect(report.totalEdges).toBe(3);
    expect(report.dailyTotals.at(-1)).toBe(1);
    expect(report.dailyTotals.at(-2)).toBe(1);
    const fullSend = report.skills.find((s) => s.skillId === "full-send");
    expect(fullSend?.count).toBe(1);
    expect(fullSend?.avgDurationMs).toBe(12000);
    expect(fullSend?.invokes).toEqual(["council", "deslop", "tdd"]);
    db.close();
  });
});
