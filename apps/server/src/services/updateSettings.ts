import type { Database } from "bun:sqlite";
import { UpdateSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const SETTINGS_KEY = "updates.settings";
const DEFAULT_UPDATE_SETTINGS: UpdateSettings = { autoUpdateProviders: false };

const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(UpdateSettings));

export const readUpdateSettings = (db: Database): UpdateSettings => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  const decoded = decodeSettings(row?.value);

  return decoded._tag === "Some" ? decoded.value : DEFAULT_UPDATE_SETTINGS;
};

export const writeUpdateSettings = (db: Database, settings: UpdateSettings): UpdateSettings => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SETTINGS_KEY, JSON.stringify(settings));

  return settings;
};
