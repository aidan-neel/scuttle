import type { Database } from "bun:sqlite";

export const FALLBACK_KEY_PREFIX = "TASK";
const KEY_PATTERN = /^([A-Z]{2,4})-(\d+)$/;

export const entityKeyPrefix = (name: string): string => {
  const letters = name
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 4);
  return letters.length >= 2 ? letters : FALLBACK_KEY_PREFIX;
};

export const parseEntityKey = (
  key: string,
): { readonly prefix: string; readonly number: number } | null => {
  const match = KEY_PATTERN.exec(key);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const number = Number.parseInt(match[2], 10);
  return Number.isSafeInteger(number) ? { prefix: match[1], number } : null;
};

export const ENTITY_KEY_COUNTERS_SQL = `
  CREATE TABLE IF NOT EXISTS entity_key_counters (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL,
    value INTEGER NOT NULL,
    PRIMARY KEY (project_id, prefix)
  ) WITHOUT ROWID;
`;

export const allocateEntityKey = (db: Database, projectId: string, prefix: string): string => {
  const row = db
    .query<{ readonly value: number }, [string, string]>(
      `INSERT INTO entity_key_counters (project_id, prefix, value) VALUES (?, ?, 1)
       ON CONFLICT (project_id, prefix) DO UPDATE SET value = value + 1
       RETURNING value`,
    )
    .get(projectId, prefix);
  if (row === null) throw new Error(`Could not allocate a ${prefix} key for project ${projectId}.`);
  return `${prefix}-${row.value}`;
};

export const reserveEntityKey = (db: Database, projectId: string, key: string): void => {
  const parsed = parseEntityKey(key);
  if (parsed === null) return;
  db.query(
    `INSERT INTO entity_key_counters (project_id, prefix, value) VALUES (?, ?, ?)
     ON CONFLICT (project_id, prefix) DO UPDATE SET value = MAX(value, excluded.value)`,
  ).run(projectId, parsed.prefix, parsed.number);
};
