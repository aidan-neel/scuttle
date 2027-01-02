import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { SkillBundleEntry, SkillBundleFile, SkillsHubBundle } from "@scuttle/contracts";
import {
  INVALID_SKILL_METADATA,
  MAX_SKILL_FILE_BYTES,
  MAX_SKILLS_PER_ROOT,
  skillMetadata,
} from "./personalSkills.ts";

const SKILL_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const MAX_FILES_PER_SKILL = 60;

export const sha256Text = (content: string): string =>
  NodeCrypto.createHash("sha256").update(content, "utf8").digest("hex");

export const validateSkillId = (id: string): string | null => {
  const trimmed = id.trim();
  return SKILL_ID_RE.test(trimmed) ? trimmed : null;
};

export const validateRelativeSkillFile = (file: string): string | null => {
  const normalized = file.replace(/\\/g, "/").trim();
  if (normalized.length === 0 || normalized.startsWith("/") || normalized.includes("\0")) {
    return null;
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    return null;
  }
  return segments.join("/");
};

const isInsideDir = (root: string, candidate: string): boolean => {
  const rel = NodePath.relative(root, candidate);
  return rel.length > 0 && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
};

const collectSkillFiles = (skillDir: string): ReadonlyArray<SkillBundleFile> => {
  const files: SkillBundleFile[] = [];

  const walk = (dir: string, prefix: string) => {
    if (files.length >= MAX_FILES_PER_SKILL) return;
    let entries: ReadonlyArray<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const sorted = [...entries].toSorted((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (files.length >= MAX_FILES_PER_SKILL) break;
      if (entry.name.startsWith(".")) continue;
      const rel = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name;
      const fullPath = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const stat = NodeFS.statSync(fullPath);
        if (stat.size > MAX_SKILL_FILE_BYTES) continue;
        const content = NodeFS.readFileSync(fullPath, "utf8");
        files.push({ path: rel, content, sha256: sha256Text(content) });
      } catch {
        // Skip unreadable entries.
      }
    }
  };

  walk(skillDir, "");
  return files;
};

export const computeBundleRevision = (skills: ReadonlyArray<SkillBundleEntry>): string => {
  const hash = NodeCrypto.createHash("sha256");
  for (const entry of skills) {
    hash.update(`skill:${entry.id}\n`);
    for (const file of entry.files) {
      hash.update(`${file.path}:${file.sha256}\n`);
    }
  }
  return hash.digest("hex").slice(0, 7);
};

export const buildSkillsBundle = (
  personalDir: string,
  sourceLabel: string,
  nowIso: string,
): SkillsHubBundle => {
  const skills: SkillBundleEntry[] = [];
  let entries: ReadonlyArray<NodeFS.Dirent>;
  try {
    entries = NodeFS.readdirSync(personalDir, { withFileTypes: true });
  } catch {
    return {
      revision: computeBundleRevision([]),
      updatedAt: nowIso,
      sourceLabel,
      skills: [],
    };
  }

  const sorted = [...entries]
    .filter((entry) => !entry.name.startsWith("."))
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_SKILLS_PER_ROOT);

  for (const entry of sorted) {
    const id = validateSkillId(entry.name);
    if (id === null) continue;
    const skillDir = NodePath.join(personalDir, id);
    try {
      if (!NodeFS.statSync(skillDir).isDirectory()) continue;
    } catch {
      continue;
    }
    const files = collectSkillFiles(skillDir);
    if (!files.some((f) => f.path === "SKILL.md")) continue;
    skills.push({ id, files });
  }

  return {
    revision: computeBundleRevision(skills),
    updatedAt: nowIso,
    sourceLabel,
    skills,
  };
};

export const listLocalSkillEdits = (
  personalDir: string,
  syncedHashes: Readonly<Record<string, string>>,
): ReadonlyArray<string> => {
  const bundle = buildSkillsBundle(personalDir, "local", "");
  const edited = new Set<string>();
  for (const skill of bundle.skills) {
    for (const file of skill.files) {
      const key = `${skill.id}/${file.path}`;
      const baseline = syncedHashes[key];
      if (baseline !== undefined && baseline !== file.sha256) {
        edited.add(skill.id);
      }
    }
  }
  return [...edited].toSorted((a, b) => a.localeCompare(b));
};

export interface ApplyBundleResult {
  readonly added: number;
  readonly updated: number;
  readonly skippedConflicts: ReadonlyArray<string>;
  readonly nextSyncedHashes: Readonly<Record<string, string>>;
}

export const applySkillsBundle = (
  personalDir: string,
  bundle: SkillsHubBundle,
  syncedHashes: Readonly<Record<string, string>>,
  options: { readonly force?: boolean },
): ApplyBundleResult => {
  NodeFS.mkdirSync(personalDir, { recursive: true });
  const realRoot = NodeFS.realpathSync(personalDir);
  const nextHashes: Record<string, string> = { ...syncedHashes };
  const skippedConflicts: string[] = [];
  let added = 0;
  let updated = 0;

  for (const entry of bundle.skills) {
    const validId = validateSkillId(entry.id);
    if (validId === null) continue;

    const skillDir = NodePath.join(realRoot, validId);
    const existedBefore = NodeFS.existsSync(skillDir);
    let skillHadConflict = false;
    let skillUpdated = false;

    for (const file of entry.files) {
      const relPath = validateRelativeSkillFile(file.path);
      if (relPath === null) continue;
      if (Buffer.byteLength(file.content, "utf8") > MAX_SKILL_FILE_BYTES) continue;

      const targetPath = NodePath.resolve(skillDir, relPath);
      if (!isInsideDir(realRoot, targetPath)) continue;

      const hashKey = `${validId}/${relPath}`;
      const baseline = syncedHashes[hashKey];
      const existingContent = NodeFS.existsSync(targetPath)
        ? NodeFS.readFileSync(targetPath, "utf8")
        : null;
      const existingHash = existingContent !== null ? sha256Text(existingContent) : null;

      if (existingHash === file.sha256) {
        nextHashes[hashKey] = file.sha256;
        continue;
      }

      const locallyModified =
        existingHash !== null && baseline !== undefined && existingHash !== baseline;
      const untrackedLocal = existingHash !== null && baseline === undefined;
      if (!options.force && (locallyModified || untrackedLocal)) {
        skillHadConflict = true;
        continue;
      }

      NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
      NodeFS.writeFileSync(targetPath, file.content, "utf8");
      nextHashes[hashKey] = file.sha256;
      skillUpdated = true;
    }

    if (skillHadConflict) {
      skippedConflicts.push(validId);
    } else if (!existedBefore && skillUpdated) {
      added += 1;
    } else if (skillUpdated) {
      updated += 1;
    }
  }

  return {
    added,
    updated,
    skippedConflicts,
    nextSyncedHashes: nextHashes,
  };
};

export const writePersonalSkillFile = (
  personalDir: string,
  id: string,
  file: string,
  content: string,
):
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string } => {
  const validId = validateSkillId(id);
  if (validId === null) {
    return { ok: false, reason: "Skill ID must use letters, digits, and dashes (up to 64)." };
  }
  const relFile = validateRelativeSkillFile(file);
  if (relFile === null) {
    return { ok: false, reason: "Invalid skill file path." };
  }
  if (Buffer.byteLength(content, "utf8") > MAX_SKILL_FILE_BYTES) {
    return { ok: false, reason: `Skill file exceeds ${MAX_SKILL_FILE_BYTES / 1024} KiB.` };
  }
  if (relFile.toLowerCase() === "skill.md" && skillMetadata(content) === null) {
    return { ok: false, reason: INVALID_SKILL_METADATA };
  }

  NodeFS.mkdirSync(personalDir, { recursive: true });
  const realRoot = NodeFS.realpathSync(personalDir);
  const targetPath = NodePath.resolve(realRoot, validId, relFile);
  if (!isInsideDir(realRoot, targetPath)) {
    return { ok: false, reason: "Target path escapes the personal skills directory." };
  }

  NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
  NodeFS.writeFileSync(targetPath, content, "utf8");
  return { ok: true, path: targetPath };
};

export const deletePersonalSkill = (
  personalDir: string,
  id: string,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  const validId = validateSkillId(id);
  if (validId === null) {
    return { ok: false, reason: "Invalid skill ID." };
  }
  if (!NodeFS.existsSync(personalDir)) {
    return { ok: false, reason: "Personal skill not found." };
  }

  const realRoot = NodeFS.realpathSync(personalDir);
  const targetDir = NodePath.resolve(realRoot, validId);
  if (!isInsideDir(realRoot, targetDir)) {
    return { ok: false, reason: "Target path escapes the personal skills directory." };
  }
  if (!NodeFS.existsSync(targetDir)) {
    return { ok: false, reason: `No personal skill named "${validId}" exists.` };
  }

  NodeFS.rmSync(targetDir, { recursive: true, force: true });
  return { ok: true };
};
