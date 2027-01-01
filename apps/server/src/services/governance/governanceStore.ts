import type { Database } from "bun:sqlite";
import {
  DEFAULT_GOVERNANCE_SETTINGS,
  type GovernanceSettings,
  UpdateGovernanceSettings,
} from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const SETTINGS_KEY = "governance.settings";

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(UpdateGovernanceSettings));

/** Only what the user changed, so a new default reaches everyone who never touched that part. */
const readStored = (db: Database): UpdateGovernanceSettings => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  return Option.getOrElse(decodeStored(row?.value), () => ({}));
};

export const readGovernanceSettings = (db: Database): GovernanceSettings => ({
  ...DEFAULT_GOVERNANCE_SETTINGS,
  ...readStored(db),
});

export const updateGovernanceSettings = (
  db: Database,
  update: UpdateGovernanceSettings,
): GovernanceSettings => {
  db.query("INSERT OR REPLACE INTO scuttle_meta (key, value) VALUES (?, ?)").run(
    SETTINGS_KEY,
    JSON.stringify({ ...readStored(db), ...update }),
  );
  return readGovernanceSettings(db);
};

/**
 * How many workers one run may have at once, or null for no cap. Raising or removing the server's
 * worker limit is the user asking for more, so that counts until they set a run cap.
 */
export const readRunWorkerCap = (db: Database, serverLimit: number | null): number | null => {
  const stored = readStored(db).runCaps;
  if (stored) return stored.maxConcurrentWorkers;
  if (serverLimit === null) return null;
  const row = db
    .query<{ readonly value: string }, []>(
      "SELECT value FROM scuttle_meta WHERE key = 'workers.limit'",
    )
    .get();
  return Math.max(
    DEFAULT_GOVERNANCE_SETTINGS.runCaps.maxConcurrentWorkers,
    Number(row?.value) || 0,
  );
};
