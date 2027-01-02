import type { Database } from "bun:sqlite";
import { modelInstructionsProviderFor, type ProviderKind } from "@scuttle/contracts";
import { toSingleLine } from "../contextScan/promptSafety.ts";
import { listAlwaysOnExternalSkills } from "../skills/externalSkillCatalog.ts";
import { readModelInstructions } from "./modelInstructionsStore.ts";

const MAX_SKILL_DESCRIPTION_CHARS = 300;

/** The enabled instructions of the provider that runs the turn, and never another provider's. */
export const formatModelInstructions = (db: Database, kind: ProviderKind): string => {
  const provider = modelInstructionsProviderFor(kind);
  if (provider === null) return "";
  const instructions = readModelInstructions(db, provider);
  const content = instructions.content.trim();
  if (!instructions.enabled || content.length === 0) return "";

  return [
    `<scuttle_model_instructions provider="${provider}">`,
    content,
    "</scuttle_model_instructions>",
  ].join("\n");
};

const formatAlwaysOnSkills = (db: Database, personalDir: string | undefined): string => {
  const skills = listAlwaysOnExternalSkills(db, personalDir);
  if (skills.length === 0) return "";

  return [
    "<scuttle_external_skills>",
    "The user installed these skills for you to use when they fit. Read a skill's file before you follow it.",
    ...skills.map(
      (skill) =>
        `- ${skill.id}: ${toSingleLine(skill.description, MAX_SKILL_DESCRIPTION_CHARS)} (${skill.path})`,
    ),
    "</scuttle_external_skills>",
  ].join("\n");
};

export const stackContextSections = (input: {
  readonly db: Database;
  readonly providerKind: ProviderKind;
  readonly personalSkillsDir: string | undefined;
}) => ({
  "model instructions": formatModelInstructions(input.db, input.providerKind),
  "external skills": formatAlwaysOnSkills(input.db, input.personalSkillsDir),
});
