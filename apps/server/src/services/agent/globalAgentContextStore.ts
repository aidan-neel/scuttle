import type { Database } from "bun:sqlite";
import {
  type GlobalAgentContext,
  GLOBAL_AGENT_CONTEXT_MAX_CHARS,
  type UpdateGlobalAgentContextInput,
} from "@scuttle/contracts";

const CONTENT_KEY = "global_agent_context.content";
const UPDATED_AT_KEY = "global_agent_context.updated_at";

const readMeta = (db: Database, key: string): string | null =>
  db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key)?.value ?? null;

const writeMeta = (db: Database, key: string, value: string): void => {
  db.query(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
};

export const readGlobalAgentContext = (db: Database): GlobalAgentContext => {
  const content = readMeta(db, CONTENT_KEY) ?? "";
  const updatedAt = readMeta(db, UPDATED_AT_KEY);
  return { content, updatedAt: content.length > 0 || updatedAt !== null ? updatedAt : null };
};

const capContent = (content: string, mode: "replace" | "append", current: string): string => {
  const incoming = content.trim();
  if (mode === "replace") return incoming.slice(0, GLOBAL_AGENT_CONTEXT_MAX_CHARS);

  const base = current.trim();
  const joined = base.length > 0 && incoming.length > 0 ? `${base}\n${incoming}` : base || incoming;
  if (joined.length <= GLOBAL_AGENT_CONTEXT_MAX_CHARS) return joined;

  const tail = joined.slice(joined.length - GLOBAL_AGENT_CONTEXT_MAX_CHARS);
  const lineStart = tail.indexOf("\n");
  return lineStart === -1 ? tail : tail.slice(lineStart + 1);
};

export const nextGlobalAgentContextContent = (
  current: string,
  input: UpdateGlobalAgentContextInput,
): string => capContent(input.content, input.mode ?? "replace", current);

export const writeGlobalAgentContext = (
  db: Database,
  input: UpdateGlobalAgentContextInput,
  now: string = new Date().toISOString(),
): GlobalAgentContext => {
  const content = nextGlobalAgentContextContent(readGlobalAgentContext(db).content, input);
  db.transaction(() => {
    writeMeta(db, CONTENT_KEY, content);
    writeMeta(db, UPDATED_AT_KEY, now);
  })();
  return { content, updatedAt: now };
};
