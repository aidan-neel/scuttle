import type { Database } from "bun:sqlite";

export const CLOUD_MIGRATIONS: ReadonlyArray<string> = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    github_id INTEGER NOT NULL UNIQUE,
    login TEXT NOT NULL,
    name TEXT,
    avatar_url TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE device_codes (
    device_code_hash TEXT PRIMARY KEY,
    user_code TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'consumed', 'expired')),
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX device_codes_user ON device_codes(user_id);

  CREATE TABLE pairings (
    code TEXT PRIMARY KEY,
    poll_secret_hash TEXT NOT NULL UNIQUE,
    machine_name TEXT NOT NULL,
    hostname TEXT NOT NULL,
    os TEXT NOT NULL,
    arch TEXT NOT NULL,
    scuttle_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'consumed', 'expired')),
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    name_override TEXT,
    environment_id TEXT,
    approved_at INTEGER,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX pairings_user ON pairings(user_id);

  CREATE TABLE environments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    hostname TEXT NOT NULL,
    os TEXT NOT NULL,
    arch TEXT NOT NULL,
    scuttle_version TEXT NOT NULL,
    local_server TEXT NOT NULL CHECK (local_server IN ('up', 'down', 'unknown')),
    machine_token_hash TEXT NOT NULL UNIQUE,
    last_seen_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX environments_user ON environments(user_id);

  CREATE TABLE settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE telemetry_turns (
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    turns INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    duration_sum_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (provider, model)
  );

  CREATE TABLE telemetry_turn_buckets (
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    bucket INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (provider, model, bucket)
  );

  CREATE TABLE telemetry_installs (
    install_hash TEXT PRIMARY KEY,
    last_seen_at INTEGER NOT NULL
  );
  CREATE INDEX telemetry_installs_seen ON telemetry_installs(last_seen_at);

  CREATE TABLE telemetry_app_starts (
    os_platform TEXT NOT NULL,
    is_desktop INTEGER NOT NULL,
    app_version TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (os_platform, is_desktop, app_version)
  );
  `,
  `
  CREATE TABLE users_next (
    id TEXT PRIMARY KEY,
    github_id INTEGER UNIQUE,
    email TEXT UNIQUE,
    password_hash TEXT,
    login TEXT NOT NULL,
    name TEXT,
    avatar_url TEXT,
    created_at INTEGER NOT NULL,
    CHECK (github_id IS NOT NULL OR (email IS NOT NULL AND password_hash IS NOT NULL))
  );
  INSERT INTO users_next (id, github_id, login, name, avatar_url, created_at)
    SELECT id, github_id, login, name, avatar_url, created_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_next RENAME TO users;

  CREATE TABLE metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE telemetry_accounts (
    account_hash TEXT PRIMARY KEY,
    last_seen_at INTEGER NOT NULL
  );
  CREATE INDEX telemetry_accounts_seen ON telemetry_accounts(last_seen_at);
  `,
];

const pragmaValue = (db: Database, name: string): number =>
  db.query<Record<string, number>, []>(`PRAGMA ${name}`).get()?.[name] ?? 0;

/**
 * Table rebuilds drop `users`, which would cascade-delete every child row with foreign keys on.
 * `foreign_keys` cannot change inside a transaction, so it is off around each one, and
 * `foreign_key_check` aborts the migration before commit if the rebuild orphaned a row.
 */
const applyOne = (db: Database, sql: string, version: number): void => {
  db.run("PRAGMA foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.run(sql);
      const violations = db.query("PRAGMA foreign_key_check").all();
      if (violations.length > 0) {
        throw new Error(`Migration ${version} left ${violations.length} foreign key violations.`);
      }
      db.run(`PRAGMA user_version = ${version}`);
    })();
  } finally {
    db.run("PRAGMA foreign_keys = ON");
  }
};

export const applyCloudMigrations = (db: Database): void => {
  const current = pragmaValue(db, "user_version");

  CLOUD_MIGRATIONS.slice(current).forEach((sql, index) => {
    applyOne(db, sql, current + index + 1);
  });
};
