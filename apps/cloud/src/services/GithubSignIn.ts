import { randomBytes } from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  BadRequest,
  type DatabaseError,
  type NotConfigured,
  type UpstreamFailed,
} from "../errors.ts";
import { GithubOAuth } from "../GithubOAuth.ts";
import { secretsEqual } from "../tokens.ts";
import { AccountService } from "./AccountService.ts";

const DEFAULT_RETURN_PATH = "/pair";

const MAX_RETURN_PATH = 500;

const isUnsafePathChar = (char: string): boolean => {
  const code = char.charCodeAt(0);

  return char === "\\" || code < 0x20 || code === 0x7f;
};

/** A same-site path only: one leading slash, no scheme or host, no backslash or control chars. */
const safeReturnPath = (raw: string | null): string | null => {
  if (raw === null || raw === "") return DEFAULT_RETURN_PATH;
  if (raw.length > MAX_RETURN_PATH || !raw.startsWith("/") || raw.startsWith("//")) return null;
  if ([...raw].some(isUnsafePathChar)) return null;

  return raw;
};

const StateCookie = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{1,700}$/),
);

const encodeStateCookie = (state: string, returnPath: string): string =>
  `${state}.${Buffer.from(returnPath).toString("base64url")}`;

const decodeStateCookie = (value: string): { state: string; returnPath: string | null } | null => {
  if (!Schema.is(StateCookie)(value)) return null;
  const [state = "", encodedPath = ""] = value.split(".");

  return { state, returnPath: safeReturnPath(Buffer.from(encodedPath, "base64url").toString()) };
};

const stateMismatch = new BadRequest({
  message: "Sign-in state did not match or expired. Start sign-in again.",
});

export interface CallbackInput {
  readonly code: string | null;
  readonly state: string | null;
  readonly stateCookie: string | null;
}

export class GithubSignIn extends Context.Service<
  GithubSignIn,
  {
    readonly start: (
      returnParam: string | null,
    ) => Effect.Effect<
      { readonly authorizeUrl: string; readonly stateCookie: string },
      BadRequest | NotConfigured
    >;
    readonly complete: (
      input: CallbackInput,
    ) => Effect.Effect<
      { readonly sessionToken: string; readonly returnPath: string },
      BadRequest | NotConfigured | UpstreamFailed | DatabaseError
    >;
  }
>()("scuttle/cloud/GithubSignIn") {}

export const layer = Layer.effect(
  GithubSignIn,
  Effect.gen(function* () {
    const github = yield* GithubOAuth;
    const accounts = yield* AccountService;

    const start = Effect.fn("GithubSignIn.start")(function* (returnParam: string | null) {
      const returnPath = safeReturnPath(returnParam);
      if (returnPath === null) {
        return yield* new BadRequest({
          message: "The return parameter must be a path on this site, such as /pair.",
        });
      }
      const state = randomBytes(32).toString("base64url");
      const authorizeUrl = yield* github.authorizeUrl(state);

      return { authorizeUrl, stateCookie: encodeStateCookie(state, returnPath) };
    });

    const complete = Effect.fn("GithubSignIn.complete")(function* (input: CallbackInput) {
      const saved = input.stateCookie === null ? null : decodeStateCookie(input.stateCookie);
      if (saved === null || saved.returnPath === null || input.state === null) {
        return yield* stateMismatch;
      }
      if (!secretsEqual(saved.state, input.state)) return yield* stateMismatch;
      if (input.code === null || input.code === "") {
        return yield* new BadRequest({ message: "GitHub did not return a sign-in code." });
      }
      const profile = yield* github.exchange(input.code);
      const { sessionToken } = yield* accounts.signInWithGithub(profile);

      return { sessionToken, returnPath: saved.returnPath };
    });

    return GithubSignIn.of({ start, complete });
  }),
);
