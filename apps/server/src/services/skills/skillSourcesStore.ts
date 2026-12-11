import type { Database } from "bun:sqlite";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const EXTRA_DIRS_KEY = "skills.extra_dirs";

const decodeExtraDirs = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

export const readExtraSkillDirs = (db: Database): ReadonlyArray<string> => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(EXTRA_DIRS_KEY);
  if (row === null) return [];

  return Option.getOrElse(decodeExtraDirs(row.value), () => []);
};

export const writeExtraSkillDirs = (db: Database, dirs: ReadonlyArray<string>): void => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(EXTRA_DIRS_KEY, JSON.stringify(dirs));
};
