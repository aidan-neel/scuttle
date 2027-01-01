import type { Database } from "bun:sqlite";
import { policyLines } from "../modelStack/policyText.ts";
import {
  formatResolvedModelTiers,
  type ResolvedModelTiers,
  type ScuttleSkill,
} from "@scuttle/contracts";
import { toScuttleSkills } from "../contextScan/formatRepoContext.ts";
import { escapeClosingTags, escapeXmlAttribute } from "../contextScan/promptSafety.ts";
import type { RepoContextSnapshot } from "../contextScan/snapshot.ts";
import {
  getCachedVendoredSkills,
  looksLikeSkillInvocation,
  matchSkillInvocation,
} from "../SkillService.ts";
import { loadExternalSkills } from "../skills/externalSkillCatalog.ts";
import { loadSkillCatalog } from "../skills/personalSkills.ts";
import { readExtraSkillDirs } from "../skills/skillSourcesStore.ts";

/** Personal skills load fresh on each invocation, so edits apply without a rescan. */
const userSkills = (
  db: Database,
  skillsRoot: string | undefined,
  personalDir: string | undefined,
): ReadonlyArray<ScuttleSkill> => {
  const bundled = skillsRoot ? getCachedVendoredSkills(skillsRoot) : [];
  if (!skillsRoot || personalDir === undefined) return bundled;

  return loadSkillCatalog({
    bundled,
    external: loadExternalSkills(db),
    personalDir,
    extraDirs: readExtraSkillDirs(db),
  }).skills;
};

export const formatSkillPreamble = (input: {
  readonly db: Database;
  readonly skillsRoot: string | undefined;
  readonly personalSkillsDir?: string | undefined;
  readonly repoContextScan: RepoContextSnapshot | undefined;
  readonly prompt: string;
  readonly resolvedTiers: ResolvedModelTiers;
}): string => {
  const { skillsRoot, prompt } = input;
  if (!looksLikeSkillInvocation(prompt)) return prompt;
  const skills = [
    ...userSkills(input.db, skillsRoot, input.personalSkillsDir),
    ...toScuttleSkills(input.repoContextScan?.scan.skills ?? []),
  ];
  const invocation = matchSkillInvocation(skills, prompt);
  if (invocation === null) return prompt;
  const { skill, remainder } = invocation;
  const isVendored = skill.source === "vendored";
  const attr = (value: string) => (isVendored ? value : escapeXmlAttribute(value));
  const bodyPath = isVendored ? skill.path : escapeClosingTags(skill.path);
  const header = [
    `<scuttle_skill command="${skill.command}" name="${attr(skill.name)}" path="${attr(skill.path)}"${isVendored ? ` root="${skillsRoot}"` : ` source="${skill.source}"`}>`,
    `Read and follow the skill instructions at \`${bodyPath}\`.`,
    ...(isVendored
      ? [
          `Vendored sibling skills live at \`${skillsRoot}/skills/<name>/SKILL.md\`, subagent definitions at \`${skillsRoot}/agents/\`, and standards at \`${skillsRoot}/AGENTS.md\`.`,
        ]
      : []),
    "",
    "Effective Scuttle model stack (Head -> Project -> Global; nothing is set by default):",
    formatResolvedModelTiers(input.resolvedTiers),
    ...policyLines(input.db),
    "</scuttle_skill>",
  ].join("\n");
  return remainder.length > 0 ? `${header}\n\n${remainder}` : header;
};
