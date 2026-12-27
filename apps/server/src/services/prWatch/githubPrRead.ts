import type { PrCheckItem, PrSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type GithubHttp,
  githubGraphqlAs,
  githubJson,
  githubPullPath,
  githubRepoPath,
  githubRest,
  githubText,
  splitGithubRepo,
} from "./githubHttp.ts";
import type { CiLogSource, PrTarget } from "./prPolling.ts";
import type { PrPollingError } from "./prPollingError.ts";
import {
  CheckContext,
  type GhPr,
  githubSnapshotFrom,
  ns,
  RawNote,
  toState,
} from "./prSnapshotModel.ts";

const SNAPSHOT_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number author{login} title url state isDraft headRefOid headRefName baseRefName mergeable reviewDecision updatedAt commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{... on CheckRun{name status conclusion detailsUrl} ... on StatusContext{context state targetUrl}}}}}}} comments(last:100){nodes{id author{login} body createdAt url}} reviews(last:100){nodes{id author{login} body state submittedAt}}}}}`;

const nodes = <S extends Schema.Top>(item: S) => Schema.Struct({ nodes: Schema.Array(item) });

const GraphqlPr = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.Struct({
      pullRequest: Schema.Struct({
        number: Schema.Number,
        author: RawNote.fields.author,
        title: Schema.String,
        url: Schema.String,
        state: Schema.String,
        isDraft: Schema.Boolean,
        headRefOid: ns,
        headRefName: Schema.String,
        baseRefName: Schema.String,
        mergeable: ns,
        reviewDecision: ns,
        updatedAt: ns,
        commits: nodes(
          Schema.Struct({
            commit: Schema.Struct({
              statusCheckRollup: Schema.NullOr(Schema.Struct({ contexts: nodes(CheckContext) })),
            }),
          }),
        ),
        comments: nodes(RawNote),
        reviews: nodes(RawNote),
      }),
    }),
  }),
});

const PullRefs = Schema.Array(
  Schema.Struct({
    html_url: Schema.String,
    state: Schema.String,
    head: Schema.Struct({ sha: Schema.String }),
  }),
);

const RunJobs = Schema.Struct({
  jobs: Schema.Array(Schema.Struct({ id: Schema.Number, conclusion: ns })),
});

const JOB_URL = /\/actions\/runs\/\d+\/job\/(\d+)/;
const FAILED_JOB = new Set(["failure", "timed_out", "startup_failure"]);

export const fetchGithubSnapshotHttp = (
  http: GithubHttp,
  target: PrTarget,
): Effect.Effect<PrSnapshot, PrPollingError> =>
  Effect.gen(function* () {
    const { owner, name } = splitGithubRepo(target.repo);
    const payload = yield* githubGraphqlAs(
      http,
      SNAPSHOT_QUERY,
      { owner, name, number: target.number },
      GraphqlPr,
      `Reading ${target.repo}#${target.number}`,
    );
    const inline = yield* githubJson(
      http,
      "GET",
      `${githubPullPath(target)}/comments?per_page=100`,
      Schema.Array(RawNote),
      "Reading review comments",
    ).pipe(Effect.catch(() => Effect.succeed([])));
    const { commits, comments, reviews, ...fields } = payload.data.repository.pullRequest;
    const pr: GhPr = {
      ...fields,
      statusCheckRollup: commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [],
      comments: comments.nodes,
      reviews: reviews.nodes,
    };

    return githubSnapshotFrom(target.repo, pr, inline);
  });

export const listGithubPrsForBranch = (http: GithubHttp, repo: string, branch: string) => {
  const head = encodeURIComponent(`${splitGithubRepo(repo).owner}:${branch}`);
  return githubJson(
    http,
    "GET",
    `${githubRepoPath(repo)}/pulls?head=${head}&state=all&per_page=10`,
    PullRefs,
    "Finding the pull request for this branch",
  ).pipe(
    Effect.map((pulls) =>
      pulls.map((pull) => ({
        url: pull.html_url,
        state: toState(pull.state),
        headSha: pull.head.sha,
      })),
    ),
  );
};

const jobIdOf = (check: PrCheckItem): string | undefined =>
  check.detailsUrl ? JOB_URL.exec(check.detailsUrl)?.[1] : undefined;

const failedJobIds = (http: GithubHttp, target: PrTarget, runId: string) =>
  githubJson(
    http,
    "GET",
    `${githubRepoPath(target.repo)}/actions/runs/${runId}/jobs?filter=latest&per_page=100`,
    RunJobs,
    `Listing jobs for run ${runId}`,
  ).pipe(
    Effect.map((run) =>
      run.jobs.filter((job) => FAILED_JOB.has(job.conclusion ?? "")).map((job) => String(job.id)),
    ),
  );

const jobLog = (http: GithubHttp, target: PrTarget, jobId: string) =>
  githubText(
    http,
    `${githubRepoPath(target.repo)}/actions/jobs/${jobId}/logs`,
    "application/vnd.github+json",
    `Reading logs for job ${jobId}`,
  );

export const githubCiLogSource = (
  http: GithubHttp,
  target: PrTarget,
  checks: ReadonlyArray<PrCheckItem>,
): CiLogSource => ({
  key: (check) => {
    if (!check.runId) return undefined;
    const jobId = jobIdOf(check);
    return jobId ? `job:${jobId}` : `run:${check.runId}`;
  },
  read: (check) =>
    Effect.gen(function* () {
      const jobId = jobIdOf(check);
      const jobIds = jobId ? [jobId] : yield* failedJobIds(http, target, check.runId ?? "");
      const logs: string[] = [];
      for (const id of jobIds) logs.push(yield* jobLog(http, target, id));
      const text = logs.join("\n");
      return text.trim().length > 0 ? text : undefined;
    }).pipe(Effect.catch(() => Effect.succeed(undefined))),
  fallback: () =>
    Effect.succeed(
      checks.map((c) => [c.name, c.status, c.detailsUrl ?? ""].join("\t")).join("\n") ||
        "No CI log output available.",
    ),
});

export const rerunGithubRun = (http: GithubHttp, target: PrTarget, runId: string) =>
  githubRest(
    http,
    "POST",
    `${githubRepoPath(target.repo)}/actions/runs/${runId}/rerun-failed-jobs`,
    `Rerunning failed jobs for run ${runId}`,
  );
