import type { Database } from "bun:sqlite";
import { ProviderKind } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

const KEPT_PER_CREW = 100;

const isProviderKind = Schema.is(ProviderKind);

export interface CrewFinding {
  readonly authorThreadId: ThreadId;
  /** Null when the author's provider is not known. */
  readonly authorKind: ProviderKind | null;
  readonly content: string;
  readonly createdAt: string;
}

interface FindingRow {
  readonly author_thread_id: string;
  readonly author_kind: string | null;
  readonly content: string;
  readonly created_at: string;
}

const rowToFinding = (row: FindingRow): CrewFinding => ({
  authorThreadId: ThreadId.make(row.author_thread_id),
  authorKind: isProviderKind(row.author_kind) ? row.author_kind : null,
  content: row.content,
  createdAt: row.created_at,
});

/** Newest first. */
export const listFindings = (db: Database, crewThreadId: ThreadId): ReadonlyArray<CrewFinding> =>
  db
    .query<FindingRow, [string, number]>(
      `SELECT author_thread_id, author_kind, content, created_at FROM crew_findings
       WHERE crew_thread_id = ? ORDER BY id DESC LIMIT ?`,
    )
    .all(crewThreadId, KEPT_PER_CREW)
    .map(rowToFinding);

/** Saves a finding once per crew. Sharing the same text again makes it the newest. */
export const saveFinding = (
  db: Database,
  finding: {
    readonly crewThreadId: ThreadId;
    readonly authorThreadId: ThreadId;
    readonly authorKind: ProviderKind | null;
    readonly content: string;
    readonly createdAt: string;
  },
): void => {
  db.transaction(() => {
    db.prepare(
      `INSERT OR REPLACE INTO crew_findings (crew_thread_id, author_thread_id, author_kind, content, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(
      finding.crewThreadId,
      finding.authorThreadId,
      finding.authorKind,
      finding.content,
      finding.createdAt,
    );
    db.prepare(
      `DELETE FROM crew_findings WHERE crew_thread_id = ?1 AND id NOT IN (
         SELECT id FROM crew_findings WHERE crew_thread_id = ?1 ORDER BY id DESC LIMIT ?2)`,
    ).run(finding.crewThreadId, KEPT_PER_CREW);
  })();
};
