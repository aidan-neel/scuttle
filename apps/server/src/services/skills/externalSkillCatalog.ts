import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ScuttleSkill } from "@scuttle/contracts";
import { type ExternalSkillRecord, listExternalSkillRecords } from "./externalSkillStore.ts";
import { loadSkillFolder, type SkillCatalog } from "./personalSkills.ts";

const loadRecord = (record: ExternalSkillRecord) => {
  const loaded = loadSkillFolder(NodePath.dirname(record.checkoutPath), record.id);
  if (loaded.kind !== "skill") return loaded;

  return {
    kind: "skill" as const,
    skill: {
      ...loaded.skill,
      source: "external" as const,
      hidden: record.activation === "slash",
    },
  };
};

/** Every installed Git-backed skill, read from its checkout. */
export const loadExternalSkills = (db: Database): SkillCatalog => {
  const loads = listExternalSkillRecords(db).map(loadRecord);

  return {
    skills: loads.flatMap((load) => (load.kind === "skill" ? [load.skill] : [])),
    errors: loads.flatMap((load) => (load.kind === "error" ? [load.error] : [])),
  };
};

/** Skills every agent and thread is told about. The user's own copy of one replaces its path. */
export const listAlwaysOnExternalSkills = (
  db: Database,
  personalDir: string | undefined,
): ReadonlyArray<ScuttleSkill> =>
  loadExternalSkills(db)
    .skills.filter((skill) => !skill.hidden)
    .map((skill) => {
      if (personalDir === undefined) return skill;
      const ownCopy = NodePath.join(personalDir, skill.id, "SKILL.md");

      return NodeFS.existsSync(ownCopy) ? { ...skill, path: ownCopy } : skill;
    });
