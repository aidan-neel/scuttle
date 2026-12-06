import type { Database } from "bun:sqlite";
import { type CloudUser, CloudUserId } from "@scuttle/contracts";
import { newToken, sha256Hex } from "../tokens.ts";

export interface UserRow {
  readonly id: string;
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
});

export const findUser = (db: Database, userId: string): UserRow | null =>
  db
    .query<UserRow, [string]>(
      "SELECT id, login, name, avatar_url, created_at FROM users WHERE id = ?",
    )
    .get(userId);

/** Stores only the token's hash; the caller hands the returned plaintext out exactly once. */
export const insertSession = (db: Database, userId: string, now: number): string => {
  const token = newToken("session");
  db.query(
    "INSERT INTO sessions (token_hash, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)",
  ).run(sha256Hex(token), userId, now, now);

  return token;
};
