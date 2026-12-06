import type { Database } from "bun:sqlite";

const MIGRATIONS: ReadonlyArray<string> = [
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
];

export const applyCloudMigrations = (db: Database): void => {
  const row = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
  const current = row?.user_version ?? 0;

  MIGRATIONS.slice(current).forEach((sql, index) => {
    db.transaction(() => {
      db.run(sql);
      db.run(`PRAGMA user_version = ${current + index + 1}`);
    })();
  });
};
