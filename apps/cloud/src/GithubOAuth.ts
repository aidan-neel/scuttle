import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CloudConfig } from "./config.ts";
import { NotConfigured, UpstreamFailed } from "./errors.ts";

export interface GithubProfile {
  readonly id: number;
  readonly login: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export class GithubOAuth extends Context.Service<
  GithubOAuth,
  {
    readonly authorizeUrl: (state: string) => Effect.Effect<string, NotConfigured>;
    readonly exchange: (
      code: string,
    ) => Effect.Effect<GithubProfile, NotConfigured | UpstreamFailed>;
  }
>()("scuttle/cloud/GithubOAuth") {}

const notConfigured = new NotConfigured({
  message: "GitHub sign-in is not configured on this server.",
});

const TokenResponse = Schema.Struct({ access_token: Schema.String.check(Schema.isMinLength(1)) });

const GithubUser = Schema.Struct({
  id: Schema.Number.check(Schema.isInt()),
  login: Schema.String.check(Schema.isBetweenLength(1, 100)),
  name: Schema.NullOr(Schema.String),
  avatar_url: Schema.NullOr(Schema.String),
});

const REQUEST_TIMEOUT_MS = 10_000;

/** `CloudUser` caps these, so longer GitHub values are trimmed or dropped before they are stored. */
const MAX_NAME = 200;

const MAX_AVATAR_URL = 500;

const upstreamFailed = () =>
  new UpstreamFailed({ message: "GitHub sign-in failed. Start sign-in again." });

const fetchJson = <A>(url: string, init: RequestInit, schema: Schema.Decoder<A>) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);

      const body: unknown = await response.json();

      return body;
    },
    catch: upstreamFailed,
  }).pipe(
    Effect.flatMap((raw) => Schema.decodeUnknownEffect(schema)(raw)),
    Effect.mapError(upstreamFailed),
  );

/** Talks to github.com. The only layer `main.ts` ever uses. */
export const liveLayer = Layer.effect(
  GithubOAuth,
  Effect.gen(function* () {
    const { github, publicUrl } = yield* CloudConfig;
    const redirectUri = `${publicUrl}/v1/auth/github/callback`;

    const authorizeUrl = Effect.fn("GithubOAuth.authorizeUrl")(function* (state: string) {
      if (github === null) return yield* notConfigured;
      const params = new URLSearchParams({
        client_id: github.clientId,
        redirect_uri: redirectUri,
        state,
        allow_signup: "true",
      });

      return `https://github.com/login/oauth/authorize?${params}`;
    });

    const exchange = Effect.fn("GithubOAuth.exchange")(function* (code: string) {
      if (github === null) return yield* notConfigured;
      const token = yield* fetchJson(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            client_id: github.clientId,
            client_secret: github.clientSecret,
            code,
            redirect_uri: redirectUri,
          }),
        },
        TokenResponse,
      );
      const user = yield* fetchJson(
        "https://api.github.com/user",
        {
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${token.access_token}`,
            "User-Agent": "scuttle-cloud",
          },
        },
        GithubUser,
      );

      const avatarUrl =
        user.avatar_url !== null && user.avatar_url.length <= MAX_AVATAR_URL
          ? user.avatar_url
          : null;

      return {
        id: user.id,
        login: user.login,
        name: user.name?.slice(0, MAX_NAME) ?? null,
        avatarUrl,
      };
    });

    return GithubOAuth.of({ authorizeUrl, exchange });
  }),
);
