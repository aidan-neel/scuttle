import type { Database } from "bun:sqlite";
import { DEFAULT_DEVICE_SETTINGS, DeviceSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const SETTINGS_KEY = "devices.settings";

const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(DeviceSettings));
const encodeSettings = Schema.encodeSync(Schema.fromJsonString(DeviceSettings));

export const readDeviceSettings = (db: Database): DeviceSettings => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  if (row === null) return DEFAULT_DEVICE_SETTINGS;
  const decoded = decodeSettings(row.value);

  return decoded._tag === "Some" ? decoded.value : DEFAULT_DEVICE_SETTINGS;
};

export const writeDeviceSettings = (db: Database, settings: DeviceSettings): DeviceSettings => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SETTINGS_KEY, encodeSettings(settings));

  return settings;
};
