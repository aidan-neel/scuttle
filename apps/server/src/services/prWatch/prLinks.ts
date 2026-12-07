import type { Database } from "bun:sqlite";
import type { ForgeKind, PrLink } from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";

interface PrLinkRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly forge: string;
  readonly repo: string;
  readonly pr_number: number;
  readonly url: string;
  readonly title: string;
  readonly created_at: string;
}

export interface NewPrLink {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly forge: ForgeKind;
  readonly repo: string;
  readonly number: number;
  readonly url: string;
  readonly title: string;
}

const COLS = "thread_id, project_id, forge, repo, pr_number, url, title, created_at";

const rowToLink = (row: PrLinkRow): PrLink => ({
  threadId: ThreadId.make(row.thread_id),
  projectId: ProjectId.make(row.project_id),
  forge: row.forge === "gitlab" ? "gitlab" : "github",
  repo: row.repo,
  number: row.pr_number,
  url: row.url,
  title: row.title,
  createdAt: row.created_at,
});

export const makePrLinkStore = (db: Database) => {
  const list = (threadId?: ThreadId): ReadonlyArray<PrLink> => {
    const rows =
      threadId === undefined
        ? db
            .query<PrLinkRow, []>(`SELECT ${COLS} FROM pr_thread_links ORDER BY updated_at DESC`)
            .all()
        : db
            .query<PrLinkRow, [string]>(
              `SELECT ${COLS} FROM pr_thread_links WHERE thread_id = ? ORDER BY updated_at DESC`,
            )
            .all(threadId);
    return rows.map(rowToLink);
  };

  const upsert = (link: NewPrLink, now: string): PrLink => {
    db.query(
      `INSERT INTO pr_thread_links (${COLS}, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (thread_id, repo, pr_number) DO UPDATE SET
         forge = excluded.forge,
         url = excluded.url,
         title = CASE WHEN excluded.title = '' THEN pr_thread_links.title ELSE excluded.title END,
         updated_at = excluded.updated_at`,
    ).run(
      link.threadId,
      link.projectId,
      link.forge,
      link.repo,
      link.number,
      link.url,
      link.title,
      now,
      now,
    );
    const saved = db
      .query<PrLinkRow, [string, string, number]>(
        `SELECT ${COLS} FROM pr_thread_links WHERE thread_id = ? AND repo = ? AND pr_number = ?`,
      )
      .get(link.threadId, link.repo, link.number);
    return saved === null ? { ...link, createdAt: now } : rowToLink(saved);
  };

  const remove = (threadId: ThreadId, repo?: string, number?: number): number => {
    const matches = list(threadId).filter(
      (link) =>
        (repo === undefined || link.repo === repo) &&
        (number === undefined || link.number === number),
    );
    for (const link of matches) {
      db.query(
        "DELETE FROM pr_thread_links WHERE thread_id = ? AND repo = ? AND pr_number = ?",
      ).run(threadId, link.repo, link.number);
    }
    return matches.length;
  };

  return { list, upsert, remove };
};
