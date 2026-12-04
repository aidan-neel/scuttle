import type { Database } from "bun:sqlite";
import type { SkillSettings, UpdateSkillSettingsInput } from "@scuttle/contracts";

const ENABLED_KEY = "skills.enabled";
const PROMPT_RESOLVED_KEY = "skills.opt_in_prompt_resolved";

const readFlag = (db: Database, key: string): boolean =>
  db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key)?.value === "1";

const writeFlag = (db: Database, key: string, value: boolean): void => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value ? "1" : "0");
};

export const readSkillSettings = (db: Database): SkillSettings => ({
  enabled: readFlag(db, ENABLED_KEY),
  optInPromptResolved: readFlag(db, PROMPT_RESOLVED_KEY),
});

/** Turning skills on also resolves the opt-in prompt, so it never returns after they go off again. */
export const writeSkillSettings = (
  db: Database,
  input: UpdateSkillSettingsInput,
): SkillSettings => {
  db.transaction(() => {
    if (input.enabled !== undefined) writeFlag(db, ENABLED_KEY, input.enabled);
    if (input.enabled === true || input.optInPromptResolved === true) {
      writeFlag(db, PROMPT_RESOLVED_KEY, true);
    }
  })();
  return readSkillSettings(db);
};

export const activeSkillsRoot = (
  db: Database,
  skillsRoot: string | undefined,
): string | undefined => (readSkillSettings(db).enabled ? skillsRoot : undefined);
