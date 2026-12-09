import { formatResolvedModelTiers, type ResolvedModelTiers } from "@scuttle/contracts";
import { toScuttleSkills } from "../contextScan/formatRepoContext.ts";
import { escapeClosingTags, escapeXmlAttribute } from "../contextScan/promptSafety.ts";
import type { RepoContextSnapshot } from "../contextScan/snapshot.ts";
import {
  getCachedVendoredSkills,
  looksLikeSkillInvocation,
  matchSkillInvocation,
} from "../SkillService.ts";

export const formatSkillPreamble = (input: {
  readonly skillsRoot: string | undefined;
  readonly repoContextScan: RepoContextSnapshot | undefined;
  readonly prompt: string;
  readonly resolvedTiers: ResolvedModelTiers;
}): string => {
  const { skillsRoot, prompt } = input;
  if (!looksLikeSkillInvocation(prompt)) return prompt;
  const vendored = skillsRoot ? getCachedVendoredSkills(skillsRoot) : [];
  const skills = [...vendored, ...toScuttleSkills(input.repoContextScan?.scan.skills ?? [])];
  const invocation = matchSkillInvocation(skills, prompt);
  if (invocation === null) return prompt;
  const { skill, remainder } = invocation;
  const isRepoSkill = skill.source === "repo";
  const attr = (value: string) => (isRepoSkill ? escapeXmlAttribute(value) : value);
  const bodyPath = isRepoSkill ? escapeClosingTags(skill.path) : skill.path;
  const header = [
    `<scuttle_skill command="${skill.command}" name="${attr(skill.name)}" path="${attr(skill.path)}"${isRepoSkill ? ' source="repo"' : ` root="${skillsRoot}"`}>`,
    `Read and follow the skill instructions at \`${bodyPath}\`.`,
    ...(isRepoSkill
      ? []
      : [
          `Vendored sibling skills live at \`${skillsRoot}/skills/<name>/SKILL.md\`, subagent definitions at \`${skillsRoot}/agents/\`, and standards at \`${skillsRoot}/AGENTS.md\`.`,
        ]),
    "",
    "Effective Scuttle model stack (Agent -> Project -> Global; nothing is set by default):",
    formatResolvedModelTiers(input.resolvedTiers),
    "</scuttle_skill>",
  ].join("\n");
  return remainder.length > 0 ? `${header}\n\n${remainder}` : header;
};
