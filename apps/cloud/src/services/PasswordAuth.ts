import {
  AccountEmail,
  type CloudUser,
  normalizeEmail,
  type PasswordSignInRequest,
  type PasswordSignUpRequest,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { USER_COLUMNS, type UserRow, insertSession, toCloudUser } from "../db/accounts.ts";
import { BadRequest, Conflict, type DatabaseError, RateLimited, Unauthorized } from "../errors.ts";
import { RateLimiter } from "../RateLimiter.ts";
import { newId } from "../tokens.ts";

export interface PasswordSession {
  readonly sessionToken: string;
  readonly user: CloudUser;
}

const MAX_LOGIN_LENGTH = 100;

const wrongCredentials = new Unauthorized({ message: "Email or password is incorrect." });

const emailTaken = new Conflict({
  message: "An account with this email already exists. Sign in instead.",
});

const lockedOut = new RateLimited({
  message: "Too many sign-in attempts for this account. Wait 10 minutes and try again.",
});

const emailTooLong = new BadRequest({
  message: "That email address is too long once lowercased. Use a shorter address.",
});

const isAccountEmail = Schema.is(AccountEmail);

/** Each Argon2id hash or verify holds 64 MiB, so a burst of sign-ins can't exhaust memory. */
const MAX_CONCURRENT_HASHES = 4;

const ARGON2ID = { algorithm: "argon2id" } as const;

export class PasswordAuth extends Context.Service<
  PasswordAuth,
  {
    readonly signUp: (
      request: PasswordSignUpRequest,
    ) => Effect.Effect<PasswordSession, BadRequest | Conflict | DatabaseError>;
    readonly signIn: (
      request: PasswordSignInRequest,
    ) => Effect.Effect<PasswordSession, Unauthorized | RateLimited | DatabaseError>;
  }
>()("scuttle/cloud/PasswordAuth") {}

type CredentialRow = UserRow & { readonly password_hash: string | null };

export const layer = Layer.effect(
  PasswordAuth,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;
    const limiter = yield* RateLimiter;
    const hashing = yield* Semaphore.make(MAX_CONCURRENT_HASHES);
    const dummyHash = yield* Effect.promise(() =>
      Bun.password.hash("scuttle-timing-equalizer", ARGON2ID),
    );

    const hash = (password: string) =>
      hashing.withPermits(1)(Effect.promise(() => Bun.password.hash(password, ARGON2ID)));

    const verify = (password: string, passwordHash: string) =>
      hashing.withPermits(1)(
        Effect.promise(() => Bun.password.verify(password, passwordHash).catch(() => false)),
      );

    const signUp = Effect.fn("PasswordAuth.signUp")(function* (request: PasswordSignUpRequest) {
      const email = normalizeEmail(request.email);
      if (!isAccountEmail(email)) return yield* emailTooLong;
      const passwordHash = yield* hash(request.password);
      const now = clock.now();
      const created = yield* tryDb("signUpWithPassword", () =>
        db.transaction(() => {
          const inserted = db
            .query<UserRow, [string, string, string, string, string | null, number]>(
              `INSERT INTO users (id, email, password_hash, login, name, created_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (email) DO NOTHING
               RETURNING ${USER_COLUMNS.replaceAll("users.", "")}`,
            )
            .get(
              newId("usr"),
              email,
              passwordHash,
              (email.split("@")[0] ?? email).slice(0, MAX_LOGIN_LENGTH),
              request.name ?? null,
              now,
            );
          if (inserted === null) return null;

          return { user: inserted, sessionToken: insertSession(db, inserted.id, now) };
        })(),
      );
      if (created === null) return yield* emailTaken;

      return { sessionToken: created.sessionToken, user: toCloudUser(created.user) };
    });

    const signIn = Effect.fn("PasswordAuth.signIn")(function* (request: PasswordSignInRequest) {
      const email = normalizeEmail(request.email);
      if (!(yield* limiter.take("passwordAttempts", `email:${email}`))) return yield* lockedOut;

      const row = yield* tryDb("findPasswordUser", () =>
        db
          .query<CredentialRow, [string]>(
            `SELECT ${USER_COLUMNS}, users.password_hash FROM users WHERE users.email = ?`,
          )
          .get(email),
      );
      const matches = yield* verify(request.password, row?.password_hash ?? dummyHash);
      if (row === null || row.password_hash === null || !matches) return yield* wrongCredentials;
      const sessionToken = yield* tryDb("signInWithPassword", () =>
        insertSession(db, row.id, clock.now()),
      );

      return { sessionToken, user: toCloudUser(row) };
    });

    return PasswordAuth.of({ signUp, signIn });
  }),
);
