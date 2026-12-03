import type { Database } from "bun:sqlite";

const LEGACY_LINK_MARKER = "github_issue_legacy_links_v1";

const LEGACY_URL = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/issues\/(\d+)$/;

interface LegacyRow {
  readonly id: string;
  readonly key: string;
  readonly external_url: string;
  readonly title: string;
  readonly description: string;
  readonly labels_json: string;
  readonly project_id: string;
  readonly created_at: string;
  readonly updated_at: string;
}

const linkLegacyRows = (db: Database): void => {
  const done = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(LEGACY_LINK_MARKER);
  if (done !== null) return;
  const rows = db
    .query<LegacyRow, []>(
      `SELECT i.id, i.key, i.external_url, i.title, i.description, i.labels_json, a.project_id,
              i.created_at, i.updated_at
       FROM agent_issues i
       JOIN agents a ON a.id = i.agent_id
       WHERE i.key GLOB 'GH-[0-9]*' AND i.external_url IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM github_issue_links l WHERE l.issue_id = i.id)
       ORDER BY a.created_at ASC, a.id ASC, i.created_at ASC`,
    )
    .all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO github_issue_links
       (issue_id, project_id, host, owner, repo, number, remote_state,
        remote_title, remote_body, remote_labels_json, base_title, base_body, base_labels_json,
        last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  for (const row of rows) {
    const match = LEGACY_URL.exec(row.external_url);
    if (match === null || row.key !== `GH-${match[4]}`) continue;
    // A row changed since its import may hold the user's edits. With no known base, every
    // difference from GitHub is then shown instead of overwritten.
    const untouched = row.updated_at === row.created_at;
    insert.run(
      row.id,
      row.project_id,
      match[1]!.toLowerCase(),
      match[2]!.toLowerCase(),
      match[3]!.toLowerCase(),
      Number(match[4]),
      row.title,
      row.description,
      row.labels_json,
      untouched ? row.title : "",
      untouched ? row.description : "",
      untouched ? row.labels_json : "[]",
      now,
    );
  }
  db.query("INSERT OR REPLACE INTO scuttle_meta (key, value) VALUES (?, ?)").run(
    LEGACY_LINK_MARKER,
    now,
  );
};

export const ensureGithubSyncSchemas = (db: Database): void => {
  db.transaction(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS github_issue_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        issue_id TEXT UNIQUE REFERENCES agent_issues(id) ON DELETE SET NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        host TEXT NOT NULL,
        owner TEXT NOT NULL,
        repo TEXT NOT NULL,
        number INTEGER NOT NULL,
        node_id TEXT,
        remote_state TEXT NOT NULL DEFAULT 'open',
        remote_state_reason TEXT,
        remote_title TEXT NOT NULL DEFAULT '',
        remote_body TEXT NOT NULL DEFAULT '',
        remote_labels_json TEXT NOT NULL DEFAULT '[]',
        base_title TEXT NOT NULL DEFAULT '',
        base_body TEXT NOT NULL DEFAULT '',
        base_labels_json TEXT NOT NULL DEFAULT '[]',
        remote_updated_at TEXT,
        closed_local_state TEXT,
        last_seen_at TEXT NOT NULL,
        gone_at TEXT,
        gone_reason TEXT,
        dismissed_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_github_issue_links_identity
        ON github_issue_links(project_id, host, owner, repo, number) WHERE gone_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_github_issue_links_open
        ON github_issue_links(project_id, host, owner, repo, remote_state) WHERE gone_at IS NULL;

      CREATE TABLE IF NOT EXISTS github_issue_sync (
        project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 1,
        host TEXT,
        owner TEXT,
        repo TEXT,
        agent_id TEXT,
        full_done INTEGER NOT NULL DEFAULT 0,
        full_started_at TEXT,
        full_cursor TEXT,
        full_imported INTEGER NOT NULL DEFAULT 0,
        open_estimate INTEGER,
        last_full_at TEXT,
        since TEXT,
        probe_etag TEXT,
        status_kind TEXT NOT NULL DEFAULT 'pending',
        status_detail TEXT,
        status_code TEXT,
        last_synced_at TEXT,
        next_attempt_at TEXT,
        rate_pause_until TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `);
    linkLegacyRows(db);
  })();
};
