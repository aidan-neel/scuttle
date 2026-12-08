import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { apiBaseUrl, authHeaders, type FetchFn, forgeErrorMessage } from "../gitForge/forgeHttp.ts";
import { forgeRepoPath } from "../gitForge/pullRequests.ts";
import { redactSecrets } from "../gitForge/redact.ts";
import { safeJsonParse } from "../rowDecoders.ts";
import { PrPollingError, type PrPollingErrorReason } from "./prPollingError.ts";

export interface GithubHttp {
  readonly fetch: FetchFn;
  readonly host: string;
  readonly token: string;
}

type Method = "GET" | "POST" | "PUT" | "PATCH";
type GraphqlVars = Readonly<Record<string, string | number>>;

interface SendInit {
  readonly method: Method;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly redirect?: "follow" | "manual";
}

const TIMEOUT_MS = 30_000;

const GraphqlErrors = Schema.Struct({
  errors: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          type: Schema.optionalKey(Schema.NullOr(Schema.String)),
          message: Schema.String,
        }),
      ),
    ),
  ),
});
const decodeGraphqlErrors = Schema.decodeUnknownOption(GraphqlErrors);

export const splitGithubRepo = (repo: string) => {
  const slash = repo.indexOf("/");
  return { owner: repo.slice(0, slash), name: repo.slice(slash + 1) };
};

export const githubRepoPath = (repo: string): string => {
  const { owner, name } = splitGithubRepo(repo);
  return forgeRepoPath("github", owner, name);
};

export const githubPullPath = (target: { readonly repo: string; readonly number: number }) =>
  `${githubRepoPath(target.repo)}/pulls/${target.number}`;

const graphqlUrl = (host: string): string =>
  host === "github.com" ? "https://api.github.com/graphql" : `https://${host}/api/graphql`;

const failure = (http: GithubHttp, reason: PrPollingErrorReason, detail: string) =>
  new PrPollingError({ reason, detail: redactSecrets(detail, [http.token]) });

const statusReason = (status: number): PrPollingErrorReason =>
  status === 404 ? "not-found" : status === 409 ? "conflict" : "command-failed";

const send = (http: GithubHttp, url: string, init: SendInit, label: string, auth = true) =>
  Effect.tryPromise({
    try: () =>
      http.fetch(url, {
        ...init,
        headers: { ...(auth ? authHeaders("github", http.token) : {}), ...init.headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    catch: (cause) =>
      failure(http, "command-failed", `${label} could not reach ${http.host}: ${String(cause)}`),
  });

const readText = (response: Response) => Effect.promise(() => response.text().catch(() => ""));

const checked = (http: GithubHttp, response: Response, label: string) =>
  readText(response).pipe(
    Effect.flatMap((text) => {
      if (response.ok) return Effect.succeed(text);
      if (response.status === 401) {
        return Effect.fail(
          failure(
            http,
            "command-failed",
            `${label} failed: GitHub rejected the saved credential. Reconnect in Settings → Git.`,
          ),
        );
      }
      const message = forgeErrorMessage(safeJsonParse(text)) ?? `HTTP ${response.status}`;
      return Effect.fail(
        failure(
          http,
          statusReason(response.status),
          `${label} failed (HTTP ${response.status}): ${message}`,
        ),
      );
    }),
  );

export const githubRest = (
  http: GithubHttp,
  method: Method,
  path: string,
  label: string,
  body?: unknown,
): Effect.Effect<unknown, PrPollingError> =>
  Effect.gen(function* () {
    const init: SendInit =
      body === undefined
        ? { method }
        : {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          };
    const response = yield* send(http, `${apiBaseUrl("github", http.host)}/${path}`, init, label);
    const text = yield* checked(http, response, label);

    return text.trim().length > 0 ? safeJsonParse(text) : null;
  });

const decodeAs =
  <A>(http: GithubHttp, schema: Schema.Decoder<A>, label: string) =>
  (payload: unknown) =>
    Schema.decodeUnknownEffect(schema)(payload).pipe(
      Effect.mapError(() =>
        failure(http, "command-failed", `${label} returned an unexpected response.`),
      ),
    );

export const githubJson = <A>(
  http: GithubHttp,
  method: Method,
  path: string,
  schema: Schema.Decoder<A>,
  label: string,
  body?: unknown,
): Effect.Effect<A, PrPollingError> =>
  githubRest(http, method, path, label, body).pipe(Effect.flatMap(decodeAs(http, schema, label)));

export const githubText = (
  http: GithubHttp,
  path: string,
  accept: string,
  label: string,
): Effect.Effect<string, PrPollingError> =>
  Effect.gen(function* () {
    const url = `${apiBaseUrl("github", http.host)}/${path}`;
    const first = yield* send(
      http,
      url,
      { method: "GET", headers: { Accept: accept }, redirect: "manual" },
      label,
    );
    const location = first.headers.get("location");
    if (first.status < 300 || first.status >= 400 || location === null) {
      return yield* checked(http, first, label);
    }
    const next = new URL(location, url);
    const sameOrigin = next.origin === new URL(url).origin;
    const followed = yield* send(
      http,
      next.toString(),
      { method: "GET", headers: { Accept: accept } },
      label,
      sameOrigin,
    );

    return yield* checked(http, followed, label);
  });

export const githubGraphql = (
  http: GithubHttp,
  query: string,
  variables: GraphqlVars,
  label: string,
): Effect.Effect<unknown, PrPollingError> =>
  Effect.gen(function* () {
    const response = yield* send(
      http,
      graphqlUrl(http.host),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
      },
      label,
    );
    const payload = safeJsonParse(yield* checked(http, response, label));
    const decoded = decodeGraphqlErrors(payload);
    const errors = decoded._tag === "Some" ? (decoded.value.errors ?? []) : [];
    if (errors.length > 0) {
      const reason = errors.some((e) => e.type === "NOT_FOUND") ? "not-found" : "command-failed";
      const messages = errors.map((e) => e.message).join("; ");
      return yield* failure(http, reason, `${label} failed: ${messages}`);
    }

    return payload;
  });

export const githubGraphqlAs = <A>(
  http: GithubHttp,
  query: string,
  variables: GraphqlVars,
  schema: Schema.Decoder<A>,
  label: string,
): Effect.Effect<A, PrPollingError> =>
  githubGraphql(http, query, variables, label).pipe(Effect.flatMap(decodeAs(http, schema, label)));
