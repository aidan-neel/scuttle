import type { Database } from "bun:sqlite";
import {
  type ProviderKind,
  type ThreadSearchMatch,
  type ThreadSearchResponse,
  type ThreadSearchRole,
} from "@scuttle/contracts";
import { ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { markdownToPlainText } from "@scuttle/shared/markdownPlainText";
import { searchTerms, wholeSearchTermPattern } from "@scuttle/shared/searchText";
import { lookupEnum, PROVIDER_KINDS, TURN_ORIGINS } from "./rowDecoders.ts";

const toProviderKind = (raw: string): ProviderKind => lookupEnum(PROVIDER_KINDS, raw) ?? "claude";

export const buildFtsQuery = (query: string): string | null => {
  const terms = searchTerms(query);
  if (terms.length === 0) return null;
  return terms.map((term) => `"${term.replace(/"/g, '""')}"*`).join(" AND ");
};

const plainSearchText = (text: string): string =>
  markdownToPlainText(text)
    .replace(/<?scuttle-thread:\/\/[\w-]+>?/gi, "")
    .replace(/\s+/g, " ")
    .trim();

export const extractSnippet = (clean: string, query: string, maxLength = 160): string => {
  if (clean.length <= maxLength) return clean;

  const lower = clean.toLowerCase();
  const terms = searchTerms(query);
  const phraseHit =
    terms.length > 1 ? wholeSearchTermPattern([query.trim()])?.exec(clean)?.index : undefined;
  const wholeHit = wholeSearchTermPattern(terms)?.exec(clean)?.index;
  const partialHit = terms
    .map((term) => lower.indexOf(term.toLowerCase()))
    .find((index) => index >= 0);
  const hit = phraseHit ?? wholeHit ?? partialHit ?? 0;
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
  readonly origin: string | null;
  readonly delegator_name: string | null;
  readonly delegation_brief: number;
  readonly matched_at: string;
}

const TURN_SEARCH_COLUMNS = `
  t.id AS turn_id, th.id AS thread_id, th.title AS thread_title,
  th.project_id, th.project_name, th.branch, th.provider_kind,
  t.user_message, t.assistant_message, t.origin,
  (SELECT a.name FROM agent_delegations d JOIN agents a ON a.id = d.agent_id
   WHERE d.child_thread_id = t.thread_id ORDER BY d.created_at DESC LIMIT 1) AS delegator_name,
  (EXISTS (SELECT 1 FROM agent_delegations d WHERE d.child_thread_id = t.thread_id)
   AND t.seq = (SELECT MIN(ft.seq) FROM turns ft WHERE ft.thread_id = t.thread_id)) AS delegation_brief,
  COALESCE(t.completed_at, t.started_at) AS matched_at
`;

// Substring matches FTS prefix queries miss, scanned over recent turns only.
const LIKE_FALLBACK_WINDOW = 2_000;

interface TitleRow {
  readonly id: string;
  readonly title: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly branch: string;
  readonly provider_kind: string;
  readonly updated_at: string;
}

interface TermMatcher {
  readonly pattern: RegExp | null;
  readonly lower: string;
}

const compileTermMatchers = (terms: ReadonlyArray<string>): ReadonlyArray<TermMatcher> =>
  terms.map((term) => ({ pattern: wholeSearchTermPattern([term]), lower: term.toLowerCase() }));

const matchScore = (text: string, matchers: ReadonlyArray<TermMatcher>): number => {
  const lower = text.toLowerCase();
  let score = 0;
  for (const matcher of matchers) {
    if (matcher.pattern?.test(text) === true) score += matchers.length + 1;
    else if (lower.includes(matcher.lower)) score += 1;
  }
  return score;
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
  const terms = searchTerms(query);
  const matchers = compileTermMatchers(terms);
  const likePattern = `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

  const matches: ThreadSearchMatch[] = [];
  const seenThreads = new Set<string>();

  const pushTurnRow = (row: FtsTurnRow): void => {
    if (seenThreads.has(row.thread_id) || matches.length >= limit) return;
    seenThreads.add(row.thread_id);
    const user = plainSearchText(row.user_message);
    const assistant = plainSearchText(row.assistant_message);
    const role: ThreadSearchRole =
      assistant && matchScore(assistant, matchers) >= matchScore(user, matchers)
        ? "assistant"
        : "user";
    const origin = row.delegation_brief === 1 ? "agent" : lookupEnum(TURN_ORIGINS, row.origin);
    const authorName =
      role === "user" && origin === "agent" ? (row.delegator_name ?? undefined) : undefined;

    matches.push({
      threadId: ThreadId.make(row.thread_id),
      threadTitle: row.thread_title,
      projectId: ProjectId.make(row.project_id),
      projectName: row.project_name,
      branch: row.branch,
      providerKind: toProviderKind(row.provider_kind),
      turnId: TurnId.make(row.turn_id),
      role,
      ...(origin === undefined ? {} : { origin }),
      ...(authorName === undefined ? {} : { authorName }),
      snippet: extractSnippet(role === "assistant" ? assistant : user, query),
      matchedAt: row.matched_at,
    });
  };

  if (ftsQuery !== null) {
    try {
      const sql = projectId
        ? `SELECT ${TURN_SEARCH_COLUMNS}
           FROM turns_fts f
           JOIN turns t ON t.rowid = f.rowid
           JOIN threads th ON th.id = t.thread_id
           WHERE turns_fts MATCH ? AND th.project_id = ?
           ORDER BY bm25(turns_fts) ASC, matched_at DESC
           LIMIT ?`
        : `SELECT ${TURN_SEARCH_COLUMNS}
           FROM turns_fts f
           JOIN turns t ON t.rowid = f.rowid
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
    const recentTurns = projectId
      ? `SELECT t.rowid AS rid, t.user_message, t.assistant_message
         FROM turns t JOIN threads th ON th.id = t.thread_id
         WHERE th.project_id = ?
         ORDER BY t.rowid DESC LIMIT ${LIKE_FALLBACK_WINDOW}`
      : `SELECT rowid AS rid, user_message, assistant_message
         FROM turns ORDER BY rowid DESC LIMIT ${LIKE_FALLBACK_WINDOW}`;
    const likeSql = `SELECT ${TURN_SEARCH_COLUMNS}
      FROM turns t
      JOIN threads th ON th.id = t.thread_id
      WHERE t.rowid IN (
        SELECT rid FROM (${recentTurns})
        WHERE user_message LIKE ? ESCAPE '\\' OR assistant_message LIKE ? ESCAPE '\\'
        ORDER BY rid DESC LIMIT ?
      )
      ORDER BY matched_at DESC`;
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
