import type { GithubRepo } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ForgeHttpError } from "./forgeHttp.ts";
import { type ForgeTransport, forgeCall } from "./pullRequests.ts";

const MAX_PER_PAGE = 100;
const LIST_PATH = `user/repos?sort=pushed&per_page=${MAX_PER_PAGE}&affiliation=owner,collaborator,organization_member`;

export const REPO_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

const nullableText = Schema.optionalKey(Schema.NullOr(Schema.String));

const WireRepo = Schema.Struct({
  full_name: Schema.String,
  name: Schema.String,
  owner: Schema.Struct({ login: Schema.String }),
  description: nullableText,
  private: Schema.Boolean,
  default_branch: Schema.optionalKey(Schema.String),
  clone_url: Schema.String,
  ssh_url: Schema.String,
  html_url: Schema.String,
  language: nullableText,
  updated_at: nullableText,
  pushed_at: nullableText,
});

const decodeRepo = Schema.decodeUnknownOption(WireRepo);

export const toGithubRepo = (value: unknown): GithubRepo | null => {
  const decoded = decodeRepo(value);
  if (decoded._tag !== "Some" || !REPO_SLUG.test(decoded.value.full_name)) return null;
  const wire = decoded.value;
  return {
    fullName: wire.full_name,
    owner: wire.owner.login,
    name: wire.name,
    description: wire.description ?? null,
    isPrivate: wire.private,
    defaultBranch: wire.default_branch ?? "main",
    cloneUrl: wire.clone_url,
    sshUrl: wire.ssh_url,
    htmlUrl: wire.html_url,
    language: wire.language ?? null,
    updatedAt: wire.updated_at ?? null,
    pushedAt: wire.pushed_at ?? null,
  };
};

const matches = (repo: GithubRepo, needle: string): boolean =>
  repo.fullName.toLowerCase().includes(needle) ||
  (repo.description?.toLowerCase().includes(needle) ?? false);

export const slugFromQuery = (query: string): string | null => {
  const slug = query
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/(?:\.git)?\/?$/, "");
  return REPO_SLUG.test(slug) ? slug : null;
};

const lookupSlug = (transport: ForgeTransport, slug: string) =>
  forgeCall(transport, "GET", `repos/${slug}`).pipe(
    Effect.map(toGithubRepo),
    Effect.catchIf(
      (error: ForgeHttpError) => error.status === 404,
      () => Effect.succeed(null),
    ),
  );

export const listGithubRepos = (
  transport: ForgeTransport,
  query: string,
  limit: number,
): Effect.Effect<ReadonlyArray<GithubRepo>, ForgeHttpError> =>
  Effect.gen(function* () {
    const payload = yield* forgeCall(transport, "GET", LIST_PATH);
    const owned = (Array.isArray(payload) ? payload : [])
      .map(toGithubRepo)
      .filter((repo) => repo !== null);
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return owned.slice(0, limit);

    const slug = slugFromQuery(query);
    const filtered = owned.filter((repo) => matches(repo, slug?.toLowerCase() ?? needle));
    const exact =
      slug !== null && !filtered.some((repo) => repo.fullName.toLowerCase() === slug.toLowerCase())
        ? yield* lookupSlug(transport, slug)
        : null;
    return (exact === null ? filtered : [exact, ...filtered]).slice(0, limit);
  });
