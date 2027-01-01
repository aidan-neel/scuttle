import type { Database } from "bun:sqlite";
import {
  SkillEditorSession,
  SkillsHubConfig,
  type UpdateSkillsHubConfigInput,
} from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const CONFIG_KEY = "skills.hub.config";
const LAST_SYNCED_KEY = "skills.hub.last_synced_at";
const LAST_ERROR_KEY = "skills.hub.last_error";
const SYNCED_HASHES_KEY = "skills.hub.synced_hashes";
const STANDARDS_SYNC_KEY = "skills.hub.sync_standards";
const EDITOR_SESSION_KEY = "skills.hub.editor_session";

export const DEFAULT_SKILLS_HUB_CONFIG: SkillsHubConfig = {
  mode: "local-hub",
  hubUrl: "",
  repoUrl: "",
  branch: "main",
  autoSync: true,
};

const decodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(SkillsHubConfig));
const decodeHashes = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeEditorSession = Schema.decodeUnknownOption(Schema.fromJsonString(SkillEditorSession));

const readMeta = (db: Database, key: string): string | null => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key);
  return row?.value ?? null;
};

const writeMeta = (db: Database, key: string, value: string): void => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
};

const deleteMeta = (db: Database, key: string): void => {
  db.prepare("DELETE FROM scuttle_meta WHERE key = ?").run(key);
};

export const readSkillsHubConfig = (db: Database): SkillsHubConfig => {
  const raw = readMeta(db, CONFIG_KEY);
  if (raw === null) return DEFAULT_SKILLS_HUB_CONFIG;
  return Option.getOrElse(decodeConfig(raw), () => DEFAULT_SKILLS_HUB_CONFIG);
};

export const writeSkillsHubConfig = (
  db: Database,
  patch: UpdateSkillsHubConfigInput,
): SkillsHubConfig => {
  const current = readSkillsHubConfig(db);
  const next: SkillsHubConfig = {
    mode: patch.mode ?? current.mode,
    hubUrl: patch.hubUrl !== undefined ? patch.hubUrl.trim() : current.hubUrl,
    repoUrl: patch.repoUrl !== undefined ? patch.repoUrl.trim() : current.repoUrl,
    branch:
      patch.branch !== undefined && patch.branch.trim().length > 0
        ? patch.branch.trim()
        : current.branch,
    autoSync: patch.autoSync ?? current.autoSync,
  };
  writeMeta(db, CONFIG_KEY, JSON.stringify(next));
  return next;
};

/** Off until the user turns it on, so Scuttle never edits a harness's own file unasked. */
export const readStandardsSync = (db: Database): boolean =>
  readMeta(db, STANDARDS_SYNC_KEY) === "1";

export const writeStandardsSync = (db: Database, enabled: boolean): void => {
  writeMeta(db, STANDARDS_SYNC_KEY, enabled ? "1" : "0");
};

export const readLastSyncedAt = (db: Database): string | null => readMeta(db, LAST_SYNCED_KEY);

export const writeLastSyncedAt = (db: Database, iso: string): void => {
  writeMeta(db, LAST_SYNCED_KEY, iso);
};

export const readLastSyncError = (db: Database): string | null => readMeta(db, LAST_ERROR_KEY);

export const writeLastSyncError = (db: Database, message: string | null): void => {
  if (message === null) {
    deleteMeta(db, LAST_ERROR_KEY);
    return;
  }
  writeMeta(db, LAST_ERROR_KEY, message);
};

export const readSyncedHashes = (db: Database): Readonly<Record<string, string>> => {
  const raw = readMeta(db, SYNCED_HASHES_KEY);
  if (raw === null) return {};
  return Option.getOrElse(decodeHashes(raw), () => ({}));
};

export const writeSyncedHashes = (db: Database, hashes: Readonly<Record<string, string>>): void => {
  writeMeta(db, SYNCED_HASHES_KEY, JSON.stringify(hashes));
};

export const readEditorSession = (db: Database): SkillEditorSession | null => {
  const raw = readMeta(db, EDITOR_SESSION_KEY);
  if (raw === null) return null;
  return Option.getOrElse(decodeEditorSession(raw), () => null);
};

export const writeEditorSession = (db: Database, session: SkillEditorSession): void => {
  writeMeta(db, EDITOR_SESSION_KEY, JSON.stringify(session));
};
