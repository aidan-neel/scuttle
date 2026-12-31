import type { Database } from "bun:sqlite";
import {
  DEFAULT_GOVERNANCE_SETTINGS,
  GovernanceSettings,
  type UpdateGovernanceSettings,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const SETTINGS_KEY = "governance.settings";

const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(GovernanceSettings));

export const readGovernanceSettings = (db: Database): GovernanceSettings => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  const decoded = decodeSettings(row?.value);
  return decoded._tag === "Some" ? decoded.value : DEFAULT_GOVERNANCE_SETTINGS;
};

export const updateGovernanceSettings = (
  db: Database,
  update: UpdateGovernanceSettings,
): GovernanceSettings => {
  const settings: GovernanceSettings = { ...readGovernanceSettings(db), ...update };
  db.query("INSERT OR REPLACE INTO scuttle_meta (key, value) VALUES (?, ?)").run(
    SETTINGS_KEY,
    JSON.stringify(settings),
  );
  return settings;
};
