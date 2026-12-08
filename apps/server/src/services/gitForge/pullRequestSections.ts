import type {
  PrReadSection,
  PrReviewThread,
  PrSectionsResult,
  PrSnapshot,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type GithubHttp,
  githubGraphqlAs,
  githubJson,
  githubPullPath,
  githubText,
  splitGithubRepo,
} from "../prWatch/githubHttp.ts";
import { fetchPrSnapshot, type PrTarget, runCli, runCliJson } from "../prWatch/prPolling.ts";
import { fail, type PrPollingError } from "../prWatch/prPollingError.ts";
import { commandFailure, type CommandRunner } from "./processRunner.ts";

export const DIFF_MAX_CHARS = 60_000;

const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:20){nodes{author{login} body createdAt}}}}}}}`;

const ns = Schema.NullOr(Schema.String);
const GithubThreads = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.Struct({
      pullRequest: Schema.Struct({
        reviewThreads: Schema.Struct({
          nodes: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              isResolved: Schema.Boolean,
              isOutdated: Schema.Boolean,
              path: Schema.String,
              line: Schema.NullOr(Schema.Number),
              comments: Schema.Struct({
                nodes: Schema.Array(
                  Schema.Struct({
                    author: Schema.NullOr(Schema.Struct({ login: Schema.String })),
                    body: Schema.String,
                    createdAt: Schema.String,
                  }),
                ),
              }),
            }),
          ),
        }),
      }),
    }),
  }),
});

const GitlabNote = Schema.Struct({
  author: Schema.optionalKey(Schema.NullOr(Schema.Struct({ username: Schema.String }))),
  body: Schema.String,
  created_at: Schema.String,
  resolvable: Schema.optionalKey(Schema.Boolean),
  resolved: Schema.optionalKey(Schema.Boolean),
  position: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        new_path: Schema.optionalKey(ns),
        old_path: Schema.optionalKey(ns),
        new_line: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        old_line: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      }),
    ),
  ),
});
const GitlabDiscussions = Schema.Array(
  Schema.Struct({ id: Schema.String, notes: Schema.Array(GitlabNote) }),
);
const GithubBody = Schema.Struct({ body: Schema.optionalKey(ns) });
const GitlabBody = Schema.Struct({ description: Schema.optionalKey(ns) });

export const gitlabMrPath = (target: PrTarget): string =>
  `projects/${encodeURIComponent(target.repo)}/merge_requests/${target.number}`;

const githubThreadsPayload = (runner: CommandRunner, target: PrTarget) => {
  const { owner, name } = splitGithubRepo(target.repo);
  if (target.github) {
    return githubGraphqlAs(
      target.github,
      THREADS_QUERY,
      { owner, name, number: target.number },
      GithubThreads,
      "Reading review threads",
    );
  }
  const argv = [
    "gh",
    "api",
    "graphql",
    "-f",
    `query=${THREADS_QUERY}`,
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    "-F",
    `number=${target.number}`,
  ];
  return runCliJson(runner, target, argv, GithubThreads, "gh api graphql reviewThreads");
};

const fetchGithubThreads = (runner: CommandRunner, target: PrTarget) =>
  githubThreadsPayload(runner, target).pipe(
    Effect.map((payload) =>
      payload.data.repository.pullRequest.reviewThreads.nodes.map((node): PrReviewThread => ({
        id: node.id,
        path: node.path,
        line: node.line,
        isResolved: node.isResolved,
        isOutdated: node.isOutdated,
        comments: node.comments.nodes.map((comment) => ({
          author: comment.author?.login ?? "unknown",
          body: comment.body,
          createdAt: comment.createdAt,
        })),
      })),
    ),
  );

const fetchGitlabThreads = (runner: CommandRunner, target: PrTarget) =>
  runCliJson(
    runner,
    target,
    ["glab", "api", `${gitlabMrPath(target)}/discussions?per_page=100`],
    GitlabDiscussions,
    "glab api discussions",
  ).pipe(
    Effect.map((discussions) =>
      discussions.flatMap((discussion): ReadonlyArray<PrReviewThread> => {
        const resolvable = discussion.notes.filter((note) => note.resolvable === true);
        const first = discussion.notes[0];
        if (resolvable.length === 0 || first === undefined) return [];
        return [
          {
            id: discussion.id,
            path: first.position?.new_path ?? first.position?.old_path ?? "",
            line: first.position?.new_line ?? first.position?.old_line ?? null,
            isResolved: resolvable.every((note) => note.resolved === true),
            isOutdated: false,
            comments: discussion.notes.map((note) => ({
              author: note.author?.username ?? "unknown",
              body: note.body,
              createdAt: note.created_at,
            })),
          },
        ];
      }),
    ),
  );

export const fetchReviewThreads = (
  runner: CommandRunner,
  target: PrTarget,
): Effect.Effect<ReadonlyArray<PrReviewThread>, PrPollingError> =>
  target.forge === "gitlab"
    ? fetchGitlabThreads(runner, target)
    : fetchGithubThreads(runner, target);

const githubBody = (http: GithubHttp, target: PrTarget) =>
  githubJson(http, "GET", githubPullPath(target), GithubBody, "Reading the pull request body").pipe(
    Effect.map((pr) => pr.body ?? ""),
  );

const fetchBody = (runner: CommandRunner, target: PrTarget) =>
  target.forge === "github" && target.github
    ? githubBody(target.github, target)
    : target.forge === "gitlab"
      ? runCliJson(
          runner,
          target,
          ["glab", "mr", "view", String(target.number), "-R", target.repo, "-F", "json"],
          GitlabBody,
          "glab mr view",
        ).pipe(Effect.map((mr) => mr.description ?? ""))
      : runCliJson(
          runner,
          target,
          ["gh", "pr", "view", String(target.number), "-R", target.repo, "--json", "body"],
          GithubBody,
          "gh pr view",
        ).pipe(Effect.map((pr) => pr.body ?? ""));

export const boundDiff = (patch: string, maxChars = DIFF_MAX_CHARS) => {
  if (patch.length <= maxChars) return { patch, truncated: false };
  const cut = patch.lastIndexOf("\n", maxChars);
  return { patch: patch.slice(0, cut > 0 ? cut : maxChars), truncated: true };
};

const fetchDiff = (runner: CommandRunner, target: PrTarget) => {
  if (target.forge === "github" && target.github) {
    return githubText(
      target.github,
      githubPullPath(target),
      "application/vnd.github.diff",
      "Reading the pull request diff",
    ).pipe(Effect.map((patch) => boundDiff(patch)));
  }
  const argv =
    target.forge === "gitlab"
      ? ["glab", "mr", "diff", String(target.number), "-R", target.repo, "--raw"]
      : ["gh", "pr", "diff", String(target.number), "-R", target.repo];
  return runCli(runner, target, argv).pipe(
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.succeed(boundDiff(result.stdout))
        : fail("command-failed", commandFailure(result, `${argv.slice(0, 3).join(" ")} failed`)),
    ),
  );
};

const summarize = (snapshot: PrSnapshot) => ({
  forge: snapshot.forge,
  repo: snapshot.repo,
  number: snapshot.number,
  url: snapshot.url,
  title: snapshot.title,
  state: snapshot.state,
  isDraft: snapshot.isDraft,
  headSha: snapshot.headSha,
  headBranch: snapshot.headBranch,
  baseBranch: snapshot.baseBranch,
  mergeability: snapshot.mergeable,
  ...(snapshot.reviewDecision !== undefined ? { reviewDecision: snapshot.reviewDecision } : {}),
  checks: {
    passed: snapshot.passedChecks,
    pending: snapshot.pendingChecks,
    failed: snapshot.checks.filter((check) => check.status === "failed").map((c) => c.name),
  },
});

export const fetchPrSections = (
  runner: CommandRunner,
  target: PrTarget,
  options: {
    readonly include: ReadonlyArray<PrReadSection>;
    readonly includeResolved: boolean;
  },
): Effect.Effect<PrSectionsResult, PrPollingError> =>
  Effect.gen(function* () {
    const wants = new Set(options.include);
    const snapshot = yield* fetchPrSnapshot(runner, target);
    const threadsRequested = wants.has("threads");
    const threads = yield* fetchReviewThreads(runner, target).pipe(
      Effect.map((items): ReadonlyArray<PrReviewThread> | null => items),
      Effect.catch((error) => (threadsRequested ? Effect.fail(error) : Effect.succeed(null))),
    );
    const unresolved = threads?.filter((thread) => !thread.isResolved) ?? null;
    const body = wants.has("body") ? yield* fetchBody(runner, target) : undefined;
    const diff = wants.has("diff") ? yield* fetchDiff(runner, target) : undefined;

    return {
      ...summarize(snapshot),
      unresolvedThreads: unresolved?.length ?? null,
      ...(body !== undefined ? { body } : {}),
      ...(wants.has("checks") ? { checkRuns: snapshot.checks } : {}),
      ...(threadsRequested
        ? { reviewThreads: (options.includeResolved ? threads : unresolved) ?? [] }
        : {}),
      ...(wants.has("comments") ? { comments: snapshot.comments } : {}),
      ...(diff !== undefined ? { diff } : {}),
    };
  });
