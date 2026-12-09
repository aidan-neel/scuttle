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
  readonly realPath: string;
  readonly kind: RepoRuleKind;
  readonly scopeDir: string;
}

export interface DiscoveredSkill {
  readonly id: string;
  readonly relPath: string;
  readonly absPath: string;
  readonly realPath: string;
}

export interface Discovery {
  readonly rules: ReadonlyArray<DiscoveredRule>;
  readonly skills: ReadonlyArray<DiscoveredSkill>;
}

interface WalkContext {
  readonly displayRoot: string;
  readonly canonicalRoot: string;
  readonly rules: DiscoveredRule[];
  readonly skills: DiscoveredSkill[];
  readonly deadlineAtMs: number;
  visited: number;
}

export const isInside = (canonicalRoot: string, resolved: string): boolean =>
  resolved === canonicalRoot || resolved.startsWith(canonicalRoot + NodePath.sep);

/** Resolves symlinks and returns the real path only when it stays inside the canonical checkout root. */
export const confine = async (canonicalRoot: string, target: string): Promise<string | null> => {
  const resolved = await NodeFSP.realpath(target).catch(() => null);
  return resolved !== null && isInside(canonicalRoot, resolved) ? resolved : null;
};

const sortedEntries = (entries: ReadonlyArray<Dirent>): ReadonlyArray<Dirent> =>
  entries.toSorted((a, b) => a.name.localeCompare(b.name));

const readCountedDir = async (
  ctx: WalkContext,
  dir: string,
): Promise<ReadonlyArray<Dirent> | null> => {
  if (ctx.visited >= MAX_SCAN_DIRS || Date.now() >= ctx.deadlineAtMs) return null;
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => null);
  if (entries === null) return null;
  ctx.visited += 1;
  return sortedEntries(entries);
};

/** Reads a configured rule or skill directory only after its real path is confirmed inside the checkout. */
const readConfinedDir = async (
  ctx: WalkContext,
  relDir: string,
): Promise<{ readonly realDir: string; readonly entries: ReadonlyArray<Dirent> }> => {
  const realDir = await confine(ctx.canonicalRoot, NodePath.join(ctx.canonicalRoot, relDir));
  if (realDir === null) return { realDir: "", entries: [] };
  return { realDir, entries: (await readCountedDir(ctx, realDir)) ?? [] };
};

const toRel = (...segments: ReadonlyArray<string>): string =>
  segments.filter((segment) => segment.length > 0).join("/");

const walkRuleDir = async (
  ctx: WalkContext,
  scopeDir: string,
  spec: RuleDirSpec,
  relDir: string,
  depth: number,
): Promise<void> => {
  if (depth > MAX_SCAN_DEPTH) return;
  const { realDir, entries } = await readConfinedDir(ctx, relDir);
  for (const entry of entries) {
    if (ctx.rules.length >= MAX_RULE_FILES) return;
    const relPath = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkRuleDir(ctx, scopeDir, spec, relPath, depth + 1);
      continue;
    }
    const matches = spec.extensions.some((ext) => entry.name.endsWith(ext));
    if (!entry.isFile() || !matches) continue;
    const realPath = NodePath.join(realDir, entry.name);
    const absPath = NodePath.join(ctx.displayRoot, relPath);
    ctx.rules.push({ relPath, absPath, realPath, kind: spec.kind, scopeDir });
  }
};

const discoverSkillsIn = async (
  ctx: WalkContext,
  scopeDir: string,
  segments: ReadonlyArray<string>,
): Promise<void> => {
  const relDir = toRel(scopeDir, ...segments);
  const { realDir, entries } = await readConfinedDir(ctx, relDir);
  for (const entry of entries) {
    if (ctx.skills.length >= MAX_SKILL_FILES) return;
    if (!entry.isDirectory()) continue;
    const relPath = `${relDir}/${entry.name}/SKILL.md`;
    const realPath = NodePath.join(realDir, entry.name, "SKILL.md");
    const skillFile = await NodeFSP.lstat(realPath).catch(() => null);
    if (skillFile?.isFile() !== true) continue;
    ctx.skills.push({
      id: entry.name,
      relPath,
      absPath: NodePath.join(ctx.displayRoot, relPath),
      realPath,
    });
  }
};

/** A root instruction file may be a symlink only when its target is a regular file inside the checkout. */
const resolveInstructionFile = async (
  ctx: WalkContext,
  entry: Dirent,
  relPath: string,
): Promise<string | null> => {
  if (entry.isFile()) return NodePath.join(ctx.canonicalRoot, relPath);
  if (!entry.isSymbolicLink()) return null;
  const real = await confine(ctx.canonicalRoot, NodePath.join(ctx.canonicalRoot, relPath));
  if (real === null) return null;
  const target = await NodeFSP.stat(real).catch(() => null);
  return target?.isFile() === true ? real : null;
};

const discoverAtDir = async (
  ctx: WalkContext,
  scopeDir: string,
  entries: ReadonlyArray<Dirent>,
): Promise<void> => {
  for (const entry of entries) {
    const kind = INSTRUCTION_FILES[entry.name];
    if (kind === undefined) continue;
    const relPath = toRel(scopeDir, entry.name);
    const realPath = await resolveInstructionFile(ctx, entry, relPath);
    if (realPath === null) continue;
    ctx.rules.push({
      relPath,
      absPath: NodePath.join(ctx.displayRoot, relPath),
      realPath,
      kind,
      scopeDir,
    });
  }
  for (const spec of RULE_DIRS) {
    await walkRuleDir(ctx, scopeDir, spec, toRel(scopeDir, ...spec.segments), 0);
  }
  for (const segments of SKILL_DIRS) await discoverSkillsIn(ctx, scopeDir, segments);
};

/**
 * Walks the checkout without following symlinks out of it or into dot, vendored, or build
 * directories. Every directory read, including rule and skill directories, counts toward one cap.
 * Once the scan deadline passes it stops reading directories and returns what it found.
 */
export const discoverRepoContext = async (
  root: string,
  options?: { readonly deadlineAtMs?: number; readonly canonicalRoot?: string },
): Promise<Discovery> => {
  const canonicalRoot = options?.canonicalRoot ?? (await NodeFSP.realpath(root).catch(() => null));
  if (canonicalRoot === null) return { rules: [], skills: [] };
  const ctx: WalkContext = {
    displayRoot: NodePath.resolve(root),
    canonicalRoot,
    rules: [],
    skills: [],
    deadlineAtMs: options?.deadlineAtMs ?? Number.POSITIVE_INFINITY,
    visited: 0,
  };

  const walk = async (scopeDir: string, depth: number): Promise<void> => {
    const entries = await readCountedDir(ctx, NodePath.join(canonicalRoot, scopeDir));
    if (entries === null) return;
    await discoverAtDir(ctx, scopeDir, entries);
    if (depth >= MAX_SCAN_DEPTH) return;
    for (const entry of entries) {
      const skipped = SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".");
      if (!entry.isDirectory() || skipped) continue;
      await walk(toRel(scopeDir, entry.name), depth + 1);
    }
  };

  await walk("", 0);
  return {
    rules: ctx.rules.slice(0, MAX_RULE_FILES),
    skills: ctx.skills.slice(0, MAX_SKILL_FILES),
  };
};
