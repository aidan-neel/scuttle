import type { Database } from "bun:sqlite";
import { modelInstructionsProviderFor, type ProviderKind } from "@scuttle/contracts";
import { toSingleLine } from "../contextScan/promptSafety.ts";
import { listAlwaysOnExternalSkills } from "../skills/externalSkillCatalog.ts";
import { readModelInstructions } from "./modelInstructionsStore.ts";
import { composeContextHash, storedRepoHash } from "./repoDelivery.ts";
import { hashContext } from "./turnContextItems.ts";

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
}): ReadonlyArray<string> =>
  [
    formatModelInstructions(input.db, input.providerKind),
    formatAlwaysOnSkills(input.db, input.personalSkillsDir),
  ].filter((section) => section.length > 0);

const STACK_PREFIX = "stack:";

/** What a plain thread's session last received, or "" when it never got stack context. */
const storedStackHash = (storedHash: string | null): string => {
  if (storedHash === null || !storedHash.startsWith(STACK_PREFIX)) return "";
  return storedHash.split("#repo:")[0]!;
};

const STACK_REPLACED =
  "<scuttle_stack_update>The stack context below replaces any model instructions and external skills sent earlier in this session.</scuttle_stack_update>";

const STACK_WITHDRAWN =
  "<scuttle_stack_update>The model instructions and external skills sent earlier in this session no longer apply. Stop following them.</scuttle_stack_update>";

export interface ThreadStackDelivery {
  /** What this turn carries. Empty when the session already has the current stack context. */
  readonly sections: ReadonlyArray<string>;
  readonly needsRepo: boolean;
  /** Undefined when what the session holds did not change. */
  readonly nextHash: string | undefined;
}

/**
 * Decides what stack and repo context a plain thread's turn carries. Threads without either keep
 * no hash, so their prompts and stored state stay as they were before stack context existed.
 */
export const planThreadStackDelivery = (input: {
  readonly sections: ReadonlyArray<string>;
  readonly repoHash: string | null;
  readonly storedHash: string | null;
  readonly isFreshProviderSession: boolean;
}): ThreadStackDelivery => {
  const { sections, repoHash, storedHash, isFreshProviderSession } = input;
  const stackHash =
    sections.length === 0 ? "" : `${STACK_PREFIX}${hashContext(sections.join("\n"))}`;
  const currentHash = composeContextHash(stackHash, repoHash);
  const needsHash =
    currentHash !== (storedHash ?? "") || (isFreshProviderSession && currentHash !== "");

  return {
    sections: isFreshProviderSession
      ? sections
      : changedStackSections(sections, stackHash, storedStackHash(storedHash)),
    needsRepo:
      repoHash !== null && (isFreshProviderSession || storedRepoHash(storedHash) !== repoHash),
    nextHash: needsHash ? currentHash : undefined,
  };
};

const changedStackSections = (
  sections: ReadonlyArray<string>,
  stackHash: string,
  previousHash: string,
): ReadonlyArray<string> => {
  if (stackHash === previousHash) return [];
  if (sections.length === 0) return [STACK_WITHDRAWN];
  return previousHash === "" ? sections : [STACK_REPLACED, ...sections];
};
