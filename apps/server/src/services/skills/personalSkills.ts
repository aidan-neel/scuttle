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
export const skillMetadata = (markdown: string) => {
  const fields = parseFrontmatter(markdown);
  const meta = decodeFrontmatter(fields);
  if (meta._tag === "None") return null;
  return {
    ...meta.value,
    hidden: frontmatterBoolean(fields, "disable-model-invocation") === true,
  };
};

export const INVALID_SKILL_METADATA =
  "Frontmatter needs a name (up to 64 characters) and a description (up to 1024).";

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

type RootKind = "personal" | "agent";

const loadSkill = (realRoot: string, root: string, id: string, kind: RootKind): SkillLoad => {
  const entryPath = NodePath.join(root, id);
  const realDir = realpathOrNull(entryPath);
  if (realDir === null) return failed(entryPath, "The link is broken.");
  if (kind === "personal" && !isInside(realRoot, realDir)) {
    return failed(entryPath, `Resolves to ${realDir}, outside ${root}. Move the skill inside it.`);
  }
  if (!NodeFS.statSync(realDir).isDirectory()) return { kind: "ignored" };
  const skillFile = NodePath.join(realDir, "SKILL.md");
  if (kind === "agent" && !NodeFS.lstatSync(skillFile, { throwIfNoEntry: false })) {
    return { kind: "ignored" };
  }
  if (!SKILL_ID_RE.test(id)) {
    return failed(entryPath, "Folder names use letters, digits, and dashes (up to 64).");
  }

  const realFile = realpathOrNull(skillFile);
  if (realFile === null) return failed(entryPath, "Add a SKILL.md file to this folder.");
  // An agent may install a link to a whole skill. Its files must stay inside that skill.
  const boundary = kind === "agent" ? realDir : realRoot;
  if (!isInside(boundary, realFile)) {
    return failed(skillFile, `Resolves to ${realFile}, outside ${boundary}.`);
  }
  const stat = NodeFS.statSync(realFile);
  if (!stat.isFile()) return failed(skillFile, "SKILL.md must be a file.");
  if (stat.size > MAX_SKILL_FILE_BYTES) {
    return failed(skillFile, `SKILL.md is over ${MAX_SKILL_FILE_BYTES / 1024} KiB.`);
  }

  const meta = skillMetadata(NodeFS.readFileSync(realFile, "utf8"));
  if (meta === null) return failed(skillFile, INVALID_SKILL_METADATA);

  return {
    kind: "skill",
    skill: {
      id,
      command: `${SKILL_COMMAND_PREFIX}${id}`,
      ...meta,
      path: realFile,
      source: "personal",
      ...(kind === "agent" ? { importedFromAgent: true as const } : {}),
    },
  };
};

const loadSkillSafely = (realRoot: string, root: string, id: string, kind: RootKind): SkillLoad => {
  try {
    return loadSkill(realRoot, root, id, kind);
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
    : loadSkillSafely(realRoot, root, id, "personal");
};

/** Scans one personal root: each child folder holding a SKILL.md is a skill. */
export const scanPersonalSkillRoot = (
  root: string,
  options:
    | { readonly missingIsError: boolean; readonly kind?: "personal" }
    | { readonly kind: "agent"; readonly claimed: ReadonlySet<string> },
): SkillCatalog => {
  const realRoot = realpathOrNull(root);
  if (realRoot === null) {
    return {
      skills: [],
      errors:
        options.kind !== "agent" && options.missingIsError
          ? [{ path: root, reason: "The folder does not exist." }]
          : [],
    };
  }
  let names: string[];
  try {
    if (!NodeFS.statSync(realRoot).isDirectory()) {
      return { skills: [], errors: [{ path: root, reason: "This path is not a folder." }] };
    }
    names = NodeFS.readdirSync(realRoot)
      .filter((name) => !name.startsWith("."))
      .toSorted((a, b) => a.localeCompare(b));
  } catch {
    return { skills: [], errors: [{ path: root, reason: "Could not read this folder." }] };
  }

  const skills: ScuttleSkill[] = [];
  const errors: SkillLoadError[] = [];
  for (const name of names.slice(0, MAX_SKILLS_PER_ROOT)) {
    if (options.kind === "agent" && options.claimed.has(name.toLowerCase())) continue;
    const loaded = loadSkillSafely(realRoot, root, name, options.kind ?? "personal");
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
 * Explicit personal and Git installs win over automatic imports, then bundled skills. Between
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
  const checkoutPaths = new Set(external.skills.map((skill) => skill.path));
  const errors: SkillLoadError[] = [...external.errors];
  for (const scan of personalScans) {
    errors.push(...scan.errors);
    for (const skill of scan.skills) {
      // A harness link back to a Git install must retain the checkout's activation and ownership.
      if (skill.importedFromAgent && checkoutPaths.has(skill.path)) continue;
      const key = skill.id.toLowerCase();
      const first = personal.get(key);
      if (first?.path === skill.path) continue;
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
  readonly agentDirs?: ReadonlyArray<string> | undefined;
}

export const loadSkillCatalog = (roots: SkillRoots): SkillCatalog => {
  const personalReal = realpathOrNull(roots.personalDir) ?? roots.personalDir;
  const agents = new Set(roots.agentDirs?.map(realpathOrNull).filter((dir) => dir !== null));
  const seen = new Set([personalReal]);
  const personal = scanPersonalSkillRoot(roots.personalDir, { missingIsError: false });
  const scans = [personal];
  const personalIds = new Set(personal.skills.map((skill) => skill.id.toLowerCase()));
  for (const dir of roots.extraDirs) {
    const real = realpathOrNull(dir) ?? dir;
    if (seen.has(real)) continue;
    seen.add(real);
    scans.push(
      scanPersonalSkillRoot(
        dir,
        agents.has(real) ? { kind: "agent", claimed: personalIds } : { missingIsError: true },
      ),
    );
  }
  const claimed = new Set(
    [roots.external, ...scans].flatMap((scan) =>
      scan.skills.map((skill) => skill.id.toLowerCase()),
    ),
  );
  for (const dir of agents) {
    if (seen.has(dir)) continue;
    const scan = scanPersonalSkillRoot(dir, { kind: "agent", claimed });
    scans.push(scan);
    for (const skill of scan.skills) claimed.add(skill.id.toLowerCase());
  }

  return mergeSkillCatalog(roots.bundled, roots.external, scans);
};
