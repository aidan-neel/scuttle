import type { Database } from "bun:sqlite";
import { type CloudUser, CloudUserId } from "@scuttle/contracts";
import { newToken, sha256Hex } from "../tokens.ts";

export interface UserRow {
  readonly id: string;
  readonly github_id: number | null;
  readonly email: string | null;
  readonly login: string;
  readonly name: string | null;
  readonly avatar_url: string | null;
  readonly created_at: number;
}

export const iso = (ms: number): string => new Date(ms).toISOString();

export const toCloudUser = (row: UserRow): CloudUser => ({
  id: CloudUserId.make(row.id),
  login: row.login,
  name: row.name,
  avatarUrl: row.avatar_url,
  createdAt: iso(row.created_at),
  provider: row.github_id === null ? "email" : "github",
  email: row.email,
});

export const USER_COLUMNS =
  "users.id, users.github_id, users.email, users.login, users.name, users.avatar_url, users.created_at";

export const findUser = (db: Database, userId: string): UserRow | null =>
  db.query<UserRow, [string]>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId);

/** Sessions slide: each use renews them, and one left unused this long is deleted. */
export const SESSION_IDLE_MS = 90 * 24 * 60 * 60_000;

/**
 * Stores only the token's hash; the caller hands the returned plaintext out exactly once.
 * Each new session also clears sessions that went idle.
 */
export const insertSession = (db: Database, userId: string, now: number): string => {
  const token = newToken("session");
  db.query("DELETE FROM sessions WHERE last_used_at <= ?").run(now - SESSION_IDLE_MS);
  db.query(
    "INSERT INTO sessions (token_hash, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)",
  ).run(sha256Hex(token), userId, now, now);

  return token;
};
