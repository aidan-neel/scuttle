import type { Database } from "bun:sqlite";
import {
  ProviderKind,
  type ThreadSearchMatch,
  type ThreadSearchResponse,
  type ThreadSearchRole,
} from "@scuttle/contracts";
import { ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

const decodeProviderKind = Schema.decodeUnknownOption(ProviderKind);

const toProviderKind = (raw: string): ProviderKind => {
  const opt = decodeProviderKind(raw);
  return opt._tag === "Some" ? opt.value : "claude";
};

const extractTerms = (query: string): ReadonlyArray<string> =>
  query
    .trim()
    .split(/[^\p{L}\p{N}_-]+/u)
    .filter((part) => part.length > 0)
    .slice(0, 8);

export const buildFtsQuery = (query: string): string | null => {
  const terms = extractTerms(query);
  if (terms.length === 0) return null;
  return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(" AND ");
};

const cleanWhitespace = (text: string): string => text.replace(/\s+/g, " ").trim();

export const extractSnippet = (text: string, query: string, maxLength = 160): string => {
  const clean = cleanWhitespace(text);
  if (clean.length <= maxLength) return clean;
  const lower = clean.toLowerCase();
  const terms = [query.trim().toLowerCase(), ...extractTerms(query).map((t) => t.toLowerCase())];
  let hit = -1;
  for (const term of terms) {
    if (term.length === 0) continue;
    const idx = lower.indexOf(term);
    if (idx !== -1) {
      hit = idx;
      break;
    }
  }
  if (hit === -1) return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
  const lead = Math.floor(maxLength * 0.35);
  const start = Math.max(0, hit - lead);
  const end = Math.min(clean.length, start + maxLength);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
};

interface FtsTurnRow {
  readonly turn_id: string;
  readonly thread_id: string;
  readonly thread_title: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly branch: string;
  readonly provider_kind: string;
  readonly user_message: string;
  readonly assistant_message: string;
  readonly matched_at: string;
}

interface TitleRow {
  readonly id: string;
  readonly title: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly branch: string;
  readonly provider_kind: string;
  readonly updated_at: string;
}

const pickMatchedRole = (
  userMessage: string,
  assistantMessage: string,
  query: string,
): { readonly role: ThreadSearchRole; readonly source: string } => {
  const terms = [query.trim().toLowerCase(), ...extractTerms(query).map((t) => t.toLowerCase())];
  const userLower = userMessage.toLowerCase();
  const assistantLower = assistantMessage.toLowerCase();
  const userHit = terms.some((term) => term.length > 0 && userLower.includes(term));
  const assistantHit = terms.some((term) => term.length > 0 && assistantLower.includes(term));
  if (assistantHit && !userHit) return { role: "assistant", source: assistantMessage };
  if (userHit) return { role: "user", source: userMessage };
  if (assistantMessage.trim().length > 0) return { role: "assistant", source: assistantMessage };
  return { role: "user", source: userMessage };
};

export const searchThreadsInDb = (
  db: Database,
  rawQuery: string,
  options?: { readonly projectId?: string; readonly limit?: number },
): ThreadSearchResponse => {
  const query = rawQuery.trim();
  const limit = Math.max(1, Math.min(50, options?.limit ?? 20));
  if (query.length === 0) return { query: "", matches: [] };

  const projectId = options?.projectId?.trim() || null;
  const ftsQuery = buildFtsQuery(query);
  const likePattern = `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

  const matches: ThreadSearchMatch[] = [];
  const seenThreads = new Set<string>();

  const pushTurnRow = (row: FtsTurnRow): void => {
    if (seenThreads.has(row.thread_id) || matches.length >= limit) return;
    seenThreads.add(row.thread_id);
    const { role, source } = pickMatchedRole(row.user_message, row.assistant_message, query);
    matches.push({
      threadId: ThreadId.make(row.thread_id),
      threadTitle: row.thread_title,
      projectId: ProjectId.make(row.project_id),
      projectName: row.project_name,
      branch: row.branch,
      providerKind: toProviderKind(row.provider_kind),
      turnId: TurnId.make(row.turn_id),
      role,
      snippet: extractSnippet(source, query),
      matchedAt: row.matched_at,
    });
  };

  if (ftsQuery !== null) {
    try {
      const sql = projectId
        ? `SELECT t.id AS turn_id, th.id AS thread_id, th.title AS thread_title,
                  th.project_id, th.project_name, th.branch, th.provider_kind,
                  t.user_message, t.assistant_message,
                  COALESCE(t.completed_at, t.started_at) AS matched_at
           FROM turns_fts f
           JOIN turns t ON t.id = f.turn_id
           JOIN threads th ON th.id = t.thread_id
           WHERE turns_fts MATCH ? AND th.project_id = ?
           ORDER BY bm25(turns_fts) ASC, matched_at DESC
           LIMIT ?`
        : `SELECT t.id AS turn_id, th.id AS thread_id, th.title AS thread_title,
                  th.project_id, th.project_name, th.branch, th.provider_kind,
                  t.user_message, t.assistant_message,
                  COALESCE(t.completed_at, t.started_at) AS matched_at
           FROM turns_fts f
           JOIN turns t ON t.id = f.turn_id
           JOIN threads th ON th.id = t.thread_id
           WHERE turns_fts MATCH ?
           ORDER BY bm25(turns_fts) ASC, matched_at DESC
           LIMIT ?`;
      const rows = projectId
        ? db.query<FtsTurnRow, [string, string, number]>(sql).all(ftsQuery, projectId, limit * 3)
        : db.query<FtsTurnRow, [string, number]>(sql).all(ftsQuery, limit * 3);
      for (const row of rows) pushTurnRow(row);
    } catch {
      // Fall back to LIKE below if FTS syntax cannot parse unusual input.
    }
  }

  if (matches.length < limit) {
    const likeSql = projectId
      ? `SELECT t.id AS turn_id, th.id AS thread_id, th.title AS thread_title,
                th.project_id, th.project_name, th.branch, th.provider_kind,
                t.user_message, t.assistant_message,
                COALESCE(t.completed_at, t.started_at) AS matched_at
         FROM turns t
         JOIN threads th ON th.id = t.thread_id
         WHERE th.project_id = ?
           AND (t.user_message LIKE ? ESCAPE '\\' OR t.assistant_message LIKE ? ESCAPE '\\')
         ORDER BY matched_at DESC
         LIMIT ?`
      : `SELECT t.id AS turn_id, th.id AS thread_id, th.title AS thread_title,
                th.project_id, th.project_name, th.branch, th.provider_kind,
                t.user_message, t.assistant_message,
                COALESCE(t.completed_at, t.started_at) AS matched_at
         FROM turns t
         JOIN threads th ON th.id = t.thread_id
         WHERE (t.user_message LIKE ? ESCAPE '\\' OR t.assistant_message LIKE ? ESCAPE '\\')
         ORDER BY matched_at DESC
         LIMIT ?`;
    const rows = projectId
      ? db
          .query<FtsTurnRow, [string, string, string, number]>(likeSql)
          .all(projectId, likePattern, likePattern, limit * 2)
      : db
          .query<FtsTurnRow, [string, string, number]>(likeSql)
          .all(likePattern, likePattern, limit * 2);
    for (const row of rows) pushTurnRow(row);
  }

  if (matches.length < limit) {
    const titleSql = projectId
      ? `SELECT id, title, project_id, project_name, branch, provider_kind, updated_at
         FROM threads
         WHERE project_id = ?
           AND (title LIKE ? ESCAPE '\\' OR branch LIKE ? ESCAPE '\\' OR project_name LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC
         LIMIT ?`
      : `SELECT id, title, project_id, project_name, branch, provider_kind, updated_at
         FROM threads
         WHERE title LIKE ? ESCAPE '\\' OR branch LIKE ? ESCAPE '\\' OR project_name LIKE ? ESCAPE '\\'
         ORDER BY updated_at DESC
         LIMIT ?`;
    const rows = projectId
      ? db
          .query<TitleRow, [string, string, string, string, number]>(titleSql)
          .all(projectId, likePattern, likePattern, likePattern, limit)
      : db
          .query<TitleRow, [string, string, string, number]>(titleSql)
          .all(likePattern, likePattern, likePattern, limit);
    for (const row of rows) {
      if (seenThreads.has(row.id) || matches.length >= limit) continue;
      seenThreads.add(row.id);
      matches.push({
        threadId: ThreadId.make(row.id),
        threadTitle: row.title,
        projectId: ProjectId.make(row.project_id),
        projectName: row.project_name,
        branch: row.branch,
        providerKind: toProviderKind(row.provider_kind),
        role: "title",
        snippet: `${row.project_name} · ${row.branch}`,
        matchedAt: row.updated_at,
      });
    }
  }

  return { query, matches };
};
