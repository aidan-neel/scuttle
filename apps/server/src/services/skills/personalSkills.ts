import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ScuttleSkill, SkillLoadError } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { frontmatterBoolean, parseFrontmatter } from "../contextScan/frontmatter.ts";

export const SKILL_COMMAND_PREFIX = "/scuttle:";
export const MAX_SKILL_FILE_BYTES = 256 * 1024;
export const MAX_SKILLS_PER_ROOT = 200;

const SKILL_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;

const PersonalSkillFrontmatter = Schema.Struct({
  name: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(64)),
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
});

const decodeFrontmatter = Schema.decodeUnknownOption(PersonalSkillFrontmatter);

export interface SkillCatalog {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly errors: ReadonlyArray<SkillLoadError>;
}

const isInside = (root: string, candidate: string): boolean => {
  const rel = NodePath.relative(root, candidate);
  return rel.length > 0 && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
};

const realpathOrNull = (path: string): string | null => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return null;
  }
};

type SkillLoad =
  | { readonly kind: "skill"; readonly skill: ScuttleSkill }
  | { readonly kind: "error"; readonly error: SkillLoadError }
  | { readonly kind: "ignored" };

const failed = (path: string, reason: string): SkillLoad => ({
  kind: "error",
  error: { path, reason },
});

const loadSkill = (realRoot: string, root: string, id: string): SkillLoad => {
  const entryPath = NodePath.join(root, id);
  const realDir = realpathOrNull(entryPath);
  if (realDir === null) return failed(entryPath, "The link is broken.");
  if (!isInside(realRoot, realDir)) {
    return failed(entryPath, `Resolves to ${realDir}, outside ${root}. Move the skill inside it.`);
  }
  if (!NodeFS.statSync(realDir).isDirectory()) return { kind: "ignored" };
  if (!SKILL_ID_RE.test(id)) {
    return failed(entryPath, "Folder names use letters, digits, and dashes (up to 64).");
  }

  const skillFile = NodePath.join(realDir, "SKILL.md");
  const realFile = realpathOrNull(skillFile);
  if (realFile === null) return failed(entryPath, "Add a SKILL.md file to this folder.");
  if (!isInside(realRoot, realFile)) {
    return failed(skillFile, `Resolves to ${realFile}, outside ${root}.`);
  }
  const stat = NodeFS.statSync(realFile);
  if (!stat.isFile()) return failed(skillFile, "SKILL.md must be a file.");
  if (stat.size > MAX_SKILL_FILE_BYTES) {
    return failed(skillFile, `SKILL.md is over ${MAX_SKILL_FILE_BYTES / 1024} KiB.`);
  }

  const fields = parseFrontmatter(NodeFS.readFileSync(realFile, "utf8"));
  const meta = decodeFrontmatter(fields);
  if (meta._tag === "None") {
    return failed(
      skillFile,
      "Frontmatter needs a name (up to 64 characters) and a description (up to 1024).",
    );
  }

  return {
    kind: "skill",
    skill: {
      id,
      command: `${SKILL_COMMAND_PREFIX}${id}`,
      name: meta.value.name,
      description: meta.value.description,
      path: realFile,
      source: "personal",
      hidden: frontmatterBoolean(fields, "disable-model-invocation") === true,
    },
  };
};

const loadSkillSafely = (realRoot: string, root: string, id: string): SkillLoad => {
  try {
    return loadSkill(realRoot, root, id);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return failed(NodePath.join(root, id), `Could not read the skill: ${reason}`);
  }
};

/** Loads the skill in `<root>/<id>`, refusing anything that resolves outside `root`. */
export const loadSkillFolder = (root: string, id: string): SkillLoad => {
  const realRoot = realpathOrNull(root);
  return realRoot === null
    ? failed(root, "The folder does not exist.")
    : loadSkillSafely(realRoot, root, id);
};

/** Scans one personal root: each child folder holding a SKILL.md is a skill. */
export const scanPersonalSkillRoot = (
  root: string,
  options: { readonly missingIsError: boolean },
): SkillCatalog => {
  const realRoot = realpathOrNull(root);
  if (realRoot === null) {
    return {
      skills: [],
      errors: options.missingIsError ? [{ path: root, reason: "The folder does not exist." }] : [],
    };
  }
  if (!NodeFS.statSync(realRoot).isDirectory()) {
    return { skills: [], errors: [{ path: root, reason: "This path is not a folder." }] };
  }

  const names = NodeFS.readdirSync(realRoot)
    .filter((name) => !name.startsWith("."))
    .toSorted((a, b) => a.localeCompare(b));
  const skills: ScuttleSkill[] = [];
  const errors: SkillLoadError[] = [];
  for (const name of names.slice(0, MAX_SKILLS_PER_ROOT)) {
    const loaded = loadSkillSafely(realRoot, root, name);
    if (loaded.kind === "skill") skills.push(loaded.skill);
    if (loaded.kind === "error") errors.push(loaded.error);
  }

  if (names.length > MAX_SKILLS_PER_ROOT) {
    errors.push({
      path: root,
      reason: `Only the first ${MAX_SKILLS_PER_ROOT} entries load; split the rest into another folder.`,
    });
  }

  return { skills, errors };
};

/**
 * Personal skills win over external ones, and both win over bundled ones with the same id. Between
 * personal roots the first root listed wins, and the later copy is reported so the user can see why
 * it is missing. An external skill hidden by a personal copy is not reported: that copy is how the
 * user edits it.
 */
export const mergeSkillCatalog = (
  bundled: ReadonlyArray<ScuttleSkill>,
  external: SkillCatalog,
  personalScans: ReadonlyArray<SkillCatalog>,
): SkillCatalog => {
  const personal = new Map<string, ScuttleSkill>();
  const errors: SkillLoadError[] = [...external.errors];
  for (const scan of personalScans) {
    errors.push(...scan.errors);
    for (const skill of scan.skills) {
      const key = skill.id.toLowerCase();
      const first = personal.get(key);
      if (first === undefined) {
        personal.set(key, skill);
        continue;
      }
      errors.push({
        path: skill.path,
        reason: `Skipped: ${skill.command} already loads from ${first.path}.`,
      });
    }
  }

  const installed = [
    ...external.skills.filter((skill) => !personal.has(skill.id.toLowerCase())),
    ...personal.values(),
  ];
  const installedIds = new Set(installed.map((skill) => skill.id.toLowerCase()));
  const bundledIds = new Set(bundled.map((skill) => skill.id.toLowerCase()));
  const overrides = installed.map((skill): ScuttleSkill =>
    bundledIds.has(skill.id.toLowerCase()) ? { ...skill, overridesBuiltIn: true } : skill,
  );
  const kept = bundled.filter((skill) => !installedIds.has(skill.id.toLowerCase()));
  const skills = [...kept, ...overrides].toSorted((a, b) => a.id.localeCompare(b.id));

  return { skills, errors };
};

export interface SkillRoots {
  readonly bundled: ReadonlyArray<ScuttleSkill>;
  readonly external: SkillCatalog;
  readonly personalDir: string;
  readonly extraDirs: ReadonlyArray<string>;
}

export const loadSkillCatalog = (roots: SkillRoots): SkillCatalog => {
  const personalReal = realpathOrNull(roots.personalDir) ?? roots.personalDir;
  const extras = roots.extraDirs.filter((dir) => (realpathOrNull(dir) ?? dir) !== personalReal);
  const scans = [
    scanPersonalSkillRoot(roots.personalDir, { missingIsError: false }),
    ...extras.map((dir) => scanPersonalSkillRoot(dir, { missingIsError: true })),
  ];

  return mergeSkillCatalog(roots.bundled, roots.external, scans);
};
