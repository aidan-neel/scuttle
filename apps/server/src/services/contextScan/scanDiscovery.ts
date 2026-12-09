import type { Dirent } from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { RepoRuleKind } from "@scuttle/contracts";

export const MAX_SCAN_DEPTH = 6;
export const MAX_SCAN_DIRS = 2_000;
export const MAX_RULE_FILES = 200;
export const MAX_SKILL_FILES = 100;

const SKIPPED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "target",
  "dist",
  "vendor",
  ".git",
  ".next",
  ".turbo",
  ".scuttle",
]);

const INSTRUCTION_FILES: Readonly<Record<string, RepoRuleKind>> = {
  "AGENTS.md": "agents_md",
  "CLAUDE.md": "claude_md",
  "GEMINI.md": "gemini_md",
};

interface RuleDirSpec {
  readonly segments: ReadonlyArray<string>;
  readonly kind: RepoRuleKind;
  readonly extensions: ReadonlyArray<string>;
}

const RULE_DIRS: ReadonlyArray<RuleDirSpec> = [
  { segments: [".cursor", "rules"], kind: "cursor_rule", extensions: [".md", ".mdc"] },
  { segments: [".capy", "rules"], kind: "capy_rule", extensions: [".md"] },
  { segments: [".scuttle", "rules"], kind: "scuttle_rule", extensions: [".md"] },
  { segments: [".claude", "rules"], kind: "claude_rule", extensions: [".md"] },
];

const SKILL_DIRS: ReadonlyArray<ReadonlyArray<string>> = [
  [".agents", "skills"],
  [".claude", "skills"],
  [".scuttle", "skills"],
];

export interface DiscoveredRule {
  readonly relPath: string;
  readonly absPath: string;
  readonly kind: RepoRuleKind;
  readonly scopeDir: string;
}

export interface DiscoveredSkill {
  readonly id: string;
  readonly relPath: string;
  readonly absPath: string;
}

export interface Discovery {
  readonly rules: ReadonlyArray<DiscoveredRule>;
  readonly skills: ReadonlyArray<DiscoveredSkill>;
}

const readDirSafe = async (dir: string): Promise<ReadonlyArray<Dirent>> => {
  try {
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true });
    return entries.toSorted((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
};

const toRel = (...segments: ReadonlyArray<string>): string =>
  segments.filter((segment) => segment.length > 0).join("/");

const walkRuleDir = async (
  root: string,
  scopeDir: string,
  spec: RuleDirSpec,
  relDir: string,
  depth: number,
  found: DiscoveredRule[],
): Promise<void> => {
  if (depth > MAX_SCAN_DEPTH) return;
  for (const entry of await readDirSafe(NodePath.join(root, relDir))) {
    if (found.length >= MAX_RULE_FILES) return;
    const relPath = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkRuleDir(root, scopeDir, spec, relPath, depth + 1, found);
      continue;
    }
    const matches = spec.extensions.some((ext) => entry.name.endsWith(ext));
    if (!entry.isFile() || !matches) continue;
    found.push({ relPath, absPath: NodePath.join(root, relPath), kind: spec.kind, scopeDir });
  }
};

const discoverSkillsIn = async (
  root: string,
  scopeDir: string,
  segments: ReadonlyArray<string>,
  found: DiscoveredSkill[],
): Promise<void> => {
  const relDir = toRel(scopeDir, ...segments);
  for (const entry of await readDirSafe(NodePath.join(root, relDir))) {
    if (found.length >= MAX_SKILL_FILES) return;
    if (!entry.isDirectory()) continue;
    const relPath = `${relDir}/${entry.name}/SKILL.md`;
    const absPath = NodePath.join(root, relPath);
    const skillFile = await NodeFSP.lstat(absPath).catch(() => null);
    if (skillFile?.isFile() !== true) continue;
    found.push({ id: entry.name, relPath, absPath });
  }
};

const discoverAtDir = async (
  root: string,
  scopeDir: string,
  entries: ReadonlyArray<Dirent>,
  rules: DiscoveredRule[],
  skills: DiscoveredSkill[],
): Promise<void> => {
  for (const entry of entries) {
    const kind = INSTRUCTION_FILES[entry.name];
    if (kind === undefined || !entry.isFile()) continue;
    const relPath = toRel(scopeDir, entry.name);
    rules.push({ relPath, absPath: NodePath.join(root, relPath), kind, scopeDir });
  }
  for (const spec of RULE_DIRS) {
    const relDir = toRel(scopeDir, ...spec.segments);
    await walkRuleDir(root, scopeDir, spec, relDir, 0, rules);
  }
  for (const segments of SKILL_DIRS) await discoverSkillsIn(root, scopeDir, segments, skills);
};

/** Walks the checkout without following symlinks or entering dot, vendored, or build directories. */
export const discoverRepoContext = async (root: string): Promise<Discovery> => {
  const rules: DiscoveredRule[] = [];
  const skills: DiscoveredSkill[] = [];
  let visited = 0;

  const walk = async (scopeDir: string, depth: number): Promise<void> => {
    if (visited >= MAX_SCAN_DIRS) return;
    visited += 1;
    const entries = await readDirSafe(NodePath.join(root, scopeDir));
    await discoverAtDir(root, scopeDir, entries, rules, skills);
    if (depth >= MAX_SCAN_DEPTH) return;
    for (const entry of entries) {
      const skipped = SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".");
      if (!entry.isDirectory() || skipped) continue;
      await walk(toRel(scopeDir, entry.name), depth + 1);
    }
  };

  await walk("", 0);
  return {
    rules: rules.slice(0, MAX_RULE_FILES),
    skills: skills.slice(0, MAX_SKILL_FILES),
  };
};
