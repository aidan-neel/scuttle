import type { ScuttleSkill } from "@scuttle/contracts";

const copyFirst = (skill: ScuttleSkill, personalDir: string): string =>
  [
    `${skill.command} comes from a Git checkout, and edits there block its updates.`,
    `Copy its folder (${skill.path.replace(/[/\\][^/\\]+$/, "")}), without .git, to ${personalDir} under the same name, and work on that copy.`,
  ].join(" ");

/** The first message to an agent asked to change a skill. */
export const skillEditPrompt = (
  skill: ScuttleSkill,
  instruction: string,
  personalDir: string,
): string => {
  const change = instruction.trim();
  const request =
    change.length > 0
      ? `Edit ${skill.command} (${skill.path}). ${change}`
      : `Read ${skill.path} (${skill.command}) and tell me what it currently does so we can edit it together.`;

  return skill.source === "external" ? `${request}\n\n${copyFirst(skill, personalDir)}` : request;
};
