import type { CloudUser } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { SESSION_IDLE_MS, type UserRow, insertSession, toCloudUser } from "../db/accounts.ts";
import { type DatabaseError, Unauthorized } from "../errors.ts";
import type { GithubProfile } from "../GithubOAuth.ts";
import { isTokenOf, newId, sha256Hex } from "../tokens.ts";

const invalidSession = new Unauthorized({
  message: "Sign in again: the session token is missing, expired, or revoked.",
});

export class AccountService extends Context.Service<
  AccountService,
  {
    readonly signInWithGithub: (
      profile: GithubProfile,
    ) => Effect.Effect<{ readonly sessionToken: string }, DatabaseError>;
    readonly authenticate: (
      token: string,
    ) => Effect.Effect<CloudUser, Unauthorized | DatabaseError>;
    readonly revokeSession: (token: string) => Effect.Effect<void, DatabaseError>;
    readonly deleteAccount: (userId: string) => Effect.Effect<void, DatabaseError>;
  }
>()("scuttle/cloud/AccountService") {}

export const layer = Layer.effect(
  AccountService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;

    const signInWithGithub = Effect.fn("AccountService.signInWithGithub")(function* (
      profile: GithubProfile,
    ) {
      const now = clock.now();
      const sessionToken = yield* tryDb("signInWithGithub", () =>
        db.transaction(() => {
          const user = db
            .query<{ id: string }, [string, number, string, string | null, string | null, number]>(
              `INSERT INTO users (id, github_id, login, name, avatar_url, created_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (github_id) DO UPDATE SET
                 login = excluded.login, name = excluded.name, avatar_url = excluded.avatar_url
               RETURNING id`,
            )
            .get(newId("usr"), profile.id, profile.login, profile.name, profile.avatarUrl, now);
          if (user === null) throw new Error("User upsert returned no row.");

          return insertSession(db, user.id, now);
        })(),
      );

      return { sessionToken };
    });

    const authenticate = Effect.fn("AccountService.authenticate")(function* (token: string) {
      if (!isTokenOf("session", token)) return yield* invalidSession;
      const tokenHash = sha256Hex(token);
      const now = clock.now();
      const user = yield* tryDb("authenticate", () => {
        const row = db
          .query<UserRow & { readonly last_used_at: number }, [string]>(
            `SELECT users.id, users.login, users.name, users.avatar_url, users.created_at,
               sessions.last_used_at
             FROM sessions JOIN users ON users.id = sessions.user_id
             WHERE sessions.token_hash = ?`,
          )
          .get(tokenHash);
        if (row === null) return null;
        if (row.last_used_at <= now - SESSION_IDLE_MS) {
          db.query("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);

          return null;
        }
        db.query("UPDATE sessions SET last_used_at = ? WHERE token_hash = ?").run(now, tokenHash);

        return row;
      });
      if (user === null) return yield* invalidSession;

      return toCloudUser(user);
    });

    const revokeSession = Effect.fn("AccountService.revokeSession")(function* (token: string) {
      yield* tryDb("revokeSession", () =>
        db.query("DELETE FROM sessions WHERE token_hash = ?").run(sha256Hex(token)),
      );
    });

    const deleteAccount = Effect.fn("AccountService.deleteAccount")(function* (userId: string) {
      yield* tryDb("deleteAccount", () => db.query("DELETE FROM users WHERE id = ?").run(userId));
    });

    return AccountService.of({ signInWithGithub, authenticate, revokeSession, deleteAccount });
  }),
);
