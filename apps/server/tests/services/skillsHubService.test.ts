import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  inspectLocalHarnesses,
  syncLocalHarnesses,
} from "../../src/services/skills/harnessSync.ts";
import {
  applySkillsBundle,
  buildSkillsBundle,
  listLocalSkillEdits,
  writePersonalSkillFile,
} from "../../src/services/skills/skillsHubBundle.ts";

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-skills-hub-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    NodeFS.rmSync(dir, { recursive: true, force: true });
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

  test("rejects invalid skill IDs and path traversal writes", () => {
    const dir = makeTempDir();
    expect(writePersonalSkillFile(dir, "../escape", "SKILL.md", SAMPLE_SKILL).ok).toBe(false);
    expect(writePersonalSkillFile(dir, "valid-skill", "../evil.md", SAMPLE_SKILL).ok).toBe(false);
    expect(writePersonalSkillFile(dir, "valid-skill", "/abs.md", SAMPLE_SKILL).ok).toBe(false);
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
});
