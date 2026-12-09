import type {
  ProviderKind,
  RepoContextFile,
  RepoSkillEntry,
  ScuttleSkill,
} from "@scuttle/contracts";
import type { RepoContextSnapshot } from "./snapshot.ts";

/** Root files each harness already loads into its own context, so Scuttle must not inline them again. */
export const HARNESS_AUTOLOADED_ROOT_FILES: Readonly<Record<ProviderKind, ReadonlyArray<string>>> =
  {
    claude: ["CLAUDE.md"],
    codex: ["AGENTS.md"],
    antigravity: [],
    opencode: [],
    copilot: [],
    "acp-registry": [],
  };

export const INLINE_FILE_CHARS = 6_000;
export const INLINE_TOTAL_CHARS = 20_000;
const MANIFEST_RULE_LIMIT = 80;
const MANIFEST_SKILL_LIMIT = 60;

const ROOT_INSTRUCTION_KINDS: ReadonlySet<RepoContextFile["kind"]> = new Set([
  "agents_md",
  "claude_md",
  "gemini_md",
]);

const REPO_SKILL_COMMAND_PREFIX = "/scuttle:";

const basename = (relPath: string): string => relPath.slice(relPath.lastIndexOf("/") + 1);

const scopeLabel = (scopeDir: string): string => (scopeDir.length === 0 ? "." : scopeDir);

const isAutoLoaded = (rule: RepoContextFile, providerKind: ProviderKind): boolean =>
  rule.scopeDir.length === 0 &&
  HARNESS_AUTOLOADED_ROOT_FILES[providerKind].includes(basename(rule.relPath));

const wantsInline = (rule: RepoContextFile): boolean =>
  rule.alwaysApply === true ||
  (rule.scopeDir.length === 0 && ROOT_INSTRUCTION_KINDS.has(rule.kind));

const ageNote = (item: { readonly ageDays: number; readonly stale: boolean }): string =>
  `${item.ageDays}d${item.stale ? " [STALE]" : ""}`;

const formatRuleLine = (rule: RepoContextFile, providerKind: ProviderKind): string => {
  const parts = [
    `- ${rule.relPath} [${rule.kind}] scope=${scopeLabel(rule.scopeDir)}`,
    ...(rule.alwaysApply === true ? ["alwaysApply"] : []),
    ...(rule.globs ? [`globs=${rule.globs.join(",")}`] : []),
    `modified ${rule.lastModifiedIso} (${ageNote(rule)})`,
    ...(isAutoLoaded(rule, providerKind) ? ["[auto-loaded by harness]"] : []),
    ...(rule.description ? [`- ${rule.description}`] : []),
  ];
  return parts.join(" ");
};

export const formatSkillIndexLine = (skill: RepoSkillEntry): string =>
  `- ${skill.id}: ${skill.name}${skill.description ? ` - ${skill.description}` : ""} (${skill.relPath}, modified ${skill.lastModifiedIso}, ${ageNote(skill)})`;

const selectInlineRules = (
  snapshot: RepoContextSnapshot,
  providerKind: ProviderKind,
): ReadonlyArray<string> => {
  const seen = new Set<string>();
  for (const rule of snapshot.scan.rules) {
    if (isAutoLoaded(rule, providerKind)) seen.add(rule.sha256);
  }
  const blocks: string[] = [];
  let budget = INLINE_TOTAL_CHARS;
  for (const rule of snapshot.scan.rules) {
    const body = snapshot.bodies.get(rule.relPath);
    const skip = !wantsInline(rule) || isAutoLoaded(rule, providerKind) || seen.has(rule.sha256);
    if (skip || body === undefined || budget <= 0) continue;
    seen.add(rule.sha256);
    const text = body.text.slice(0, Math.min(INLINE_FILE_CHARS, budget));
    const cut = body.truncated || text.length < body.text.length;
    budget -= text.length;
    blocks.push(
      `<rule path="${rule.relPath}">\n${text.trimEnd()}${cut ? `\n[truncated, read ${rule.relPath} for the rest]` : ""}\n</rule>`,
    );
  }
  return blocks;
};

export const formatRepoRules = (
  snapshot: RepoContextSnapshot,
  providerKind: ProviderKind,
): string => {
  const { rules } = snapshot.scan;
  if (rules.length === 0) return "";
  const shown = rules.slice(0, MANIFEST_RULE_LIMIT);
  const hidden = rules.length - shown.length;
  const inline = selectInlineRules(snapshot, providerKind);
  return [
    "<scuttle_repo_rules>",
    "Repo instruction and rule files, git-dated. Follow the ones whose scope and globs cover the files you touch. A [STALE] rule has not changed in 90+ days, so check it against the code before relying on it.",
    ...(inline.length > 0 ? ["", ...inline] : []),
    "",
    "Manifest:",
    ...shown.map((rule) => formatRuleLine(rule, providerKind)),
    ...(hidden > 0 ? [`- (${hidden} more rule files not listed)`] : []),
    "</scuttle_repo_rules>",
  ].join("\n");
};

export const formatRepoSkills = (snapshot: RepoContextSnapshot): string => {
  const { skills } = snapshot.scan;
  if (skills.length === 0) return "";
  const shown = skills.slice(0, MANIFEST_SKILL_LIMIT);
  const hidden = skills.length - shown.length;
  return [
    "<scuttle_repo_skills>",
    `Repo skills. Read the SKILL.md at the listed path before using one, or invoke it as ${REPO_SKILL_COMMAND_PREFIX}<id>.`,
    ...shown.map(formatSkillIndexLine),
    ...(hidden > 0 ? [`- (${hidden} more repo skills not listed)`] : []),
    "</scuttle_repo_skills>",
  ].join("\n");
};

export const formatRepoContext = (
  snapshot: RepoContextSnapshot | undefined,
  providerKind: ProviderKind,
): ReadonlyArray<string> =>
  snapshot === undefined
    ? []
    : [formatRepoRules(snapshot, providerKind), formatRepoSkills(snapshot)].filter(
        (section) => section.length > 0,
      );

export const toScuttleSkills = (
  skills: ReadonlyArray<RepoSkillEntry>,
): ReadonlyArray<ScuttleSkill> =>
  skills.map((skill) => ({
    id: skill.id,
    command: `${REPO_SKILL_COMMAND_PREFIX}${skill.id}`,
    name: skill.name,
    description: skill.description,
    path: skill.absPath,
    source: "repo",
    hidden: false,
  }));

/** Repo skills win an id collision, because the checkout's skill is the one the repo means. */
export const mergeSkills = (
  vendored: ReadonlyArray<ScuttleSkill>,
  repo: ReadonlyArray<ScuttleSkill>,
): ReadonlyArray<ScuttleSkill> => {
  const repoIds = new Set(repo.map((skill) => skill.id.toLowerCase()));
  return [...repo, ...vendored.filter((skill) => !repoIds.has(skill.id.toLowerCase()))];
};
