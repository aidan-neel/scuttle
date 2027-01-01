import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  PullRequestReviewTarget,
  ReviewDetail,
  ReviewSettings,
  ReviewFinding,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { parseRemoteUrl } from "../gitForge/gitParse.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { isSuppressed, priority } from "./reviewAdjudicate.ts";
import { command } from "./reviewDiff.ts";
import { reviewError } from "./reviewError.ts";

const ref = Schema.Struct({
  sha: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40,64}$/i)),
  ref: Schema.String,
});
const Pull = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
  head: ref,
  base: ref,
});
const Comment = Schema.Struct({ id: Schema.Int, body: Schema.NullOr(Schema.String) });
const decodePull = Schema.decodeUnknownEffect(Schema.fromJsonString(Pull));
const decodeList = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Array(Pull))),
);
const decodeComments = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Array(Comment))),
);
const invalid = () => reviewError("GitHub returned an invalid response.");

const origin = Effect.fn("Review.origin")(function* (run: CommandRunner, cwd: string) {
  const url = yield* command(run, cwd, ["git", "remote", "get-url", "origin"]);
  const parsed = yield* Effect.try({
    try: () => parseRemoteUrl(url),
    catch: () => reviewError("Invalid repository origin."),
  });
  if (
    parsed?.host !== "github.com" ||
    !/^[\w-]+$/.test(parsed.owner) ||
    !/^[\w.-]+$/.test(parsed.repo) ||
    /^\.+$/.test(parsed.repo)
  )
    return yield* reviewError("A GitHub origin is required for pull request reviews.");
  return { owner: parsed.owner, repo: parsed.repo };
});

const targetFor = (
  { owner, repo }: { owner: string; repo: string },
  pull: typeof Pull.Type,
): PullRequestReviewTarget => ({
  kind: "pull_request",
  prNumber: pull.number,
  owner,
  repo,
  title: pull.title,
  url: `https://github.com/${owner}/${repo}/pull/${pull.number}`,
  baseBranch: pull.base.ref,
  headBranch: pull.head.ref,
  baseSha: pull.base.sha,
  headSha: pull.head.sha,
});

const api = (run: CommandRunner, cwd: string, path: string, ...args: string[]) =>
  command(run, cwd, ["gh", "api", path, "--hostname", "github.com", ...args]);

export const resolvePull = Effect.fn("Review.resolvePull")(function* (
  run: CommandRunner,
  cwd: string,
  requested: PullRequestReviewTarget,
) {
  const repo = yield* origin(run, cwd);
  if (
    repo.owner.toLowerCase() !== requested.owner.toLowerCase() ||
    repo.repo.toLowerCase() !== requested.repo.toLowerCase() ||
    !Number.isSafeInteger(requested.prNumber) ||
    requested.prNumber <= 0
  )
    return yield* reviewError("The pull request does not match the project.");
  const raw = yield* api(run, cwd, `repos/${repo.owner}/${repo.repo}/pulls/${requested.prNumber}`);
  const pull = yield* decodePull(raw).pipe(Effect.mapError(invalid));
  if (
    pull.number !== requested.prNumber ||
    (requested.headSha && requested.headSha !== pull.head.sha) ||
    (requested.baseSha && requested.baseSha !== pull.base.sha)
  )
    return yield* reviewError("The pull request has changed. Rerun the review.");
  return targetFor(repo, pull);
});

export const listPulls = Effect.fn("Review.listPulls")(function* (run: CommandRunner, cwd: string) {
  const repo = yield* origin(run, cwd);
  const raw = yield* api(
    run,
    cwd,
    `repos/${repo.owner}/${repo.repo}/pulls?state=open&per_page=100`,
    "--paginate",
    "--slurp",
  );
  const pages = yield* decodeList(raw).pipe(Effect.mapError(invalid));
  return pages
    .flat()
    .map((pull) => ({ target: targetFor(repo, pull), draft: pull.draft === true }));
});

export const pullComments = Effect.fn("Review.comments")(function* (
  run: CommandRunner,
  cwd: string,
  target: PullRequestReviewTarget,
) {
  const result = yield* Effect.forEach(
    ["issues", "pulls"],
    (kind) =>
      Effect.gen(function* () {
        const raw = yield* api(
          run,
          cwd,
          `repos/${target.owner}/${target.repo}/${kind}/${target.prNumber}/comments?per_page=100`,
          "--paginate",
          "--slurp",
        );
        const pages = yield* decodeComments(raw).pipe(Effect.mapError(invalid));
        return pages
          .flat()
          .map((comment) => ({ key: `${kind}-${comment.id}`, body: comment.body ?? "" }));
      }),
    { concurrency: 2 },
  );
  return result.flat();
});

const post = (run: CommandRunner, cwd: string, path: string, body: unknown) => {
  const file = join(tmpdir(), `scuttle-review-${crypto.randomUUID()}.json`);
  return Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => writeFile(file, JSON.stringify(body), { mode: 0o600, flag: "wx" }),
      catch: () => reviewError("Cannot prepare the GitHub review."),
    }),
    () => api(run, cwd, path, "--method", "POST", "--input", file),
    () => Effect.promise(() => unlink(file).catch(() => {})),
  );
};

const findingMarker = (finding: ReviewFinding) => {
  const key = [finding.filePath, finding.startLine, finding.category, finding.title.toLowerCase()];
  return `<!-- scuttle-finding:${Bun.hash(JSON.stringify(key)).toString(16)} -->`;
};

export const postPullReview = Effect.fn("Review.postPull")(function* (
  run: CommandRunner,
  cwd: string,
  detail: ReviewDetail,
  settings: ReviewSettings,
) {
  const { review, findings } = detail;
  if (review.target.kind !== "pull_request" || review.status !== "passed" || !review.target.headSha)
    return yield* reviewError("Only a completed pull request review can be posted.");
  const target = yield* resolvePull(run, cwd, review.target);
  const root = `repos/${target.owner}/${target.repo}`;
  const path = `${root}/pulls/${target.prNumber}`;
  const marker = `<!-- scuttle-review:${target.prNumber}:${target.headSha} -->`;
  const previous = yield* api(
    run,
    cwd,
    `${path}/reviews?per_page=100`,
    "--paginate",
    "--jq",
    ".[].body",
  );
  const { maxInlineComments, checkThreshold } = settings.posting;
  const verified = findings.filter(
    (f) =>
      f.state === "open" &&
      f.verificationStatus === "verified" &&
      !isSuppressed(f) &&
      !settings.ignoredPaths.some((glob) => new Bun.Glob(glob).match(f.filePath)),
  );
  let postedComments = 0;
  if (!previous.includes(marker)) {
    const comments = yield* api(
      run,
      cwd,
      `${path}/comments?per_page=100`,
      "--paginate",
      "--jq",
      ".[].body",
    );
    const fresh = verified.filter(
      (f) => !comments.includes(findingMarker(f)) && !previous.includes(findingMarker(f)),
    );
    const inline = fresh.filter((f) => f.startLine !== undefined).slice(0, maxInlineComments);
    const describe = (f: ReviewFinding) =>
      `**${f.severity} · ${f.title}**\n\n${f.summary}\n\n${f.verificationNote ?? f.evidence}\n${findingMarker(f)}`;
    const body = [
      marker,
      "## Scuttle review",
      `Reviewed ${review.metrics.filesReviewed} files. ${verified.length} verified open findings. ${review.metrics.filesOmitted} files omitted.`,
      ...fresh
        .filter((f) => !inline.includes(f))
        .map((f) => `${f.filePath}#${f.startLine ?? 1} — ${describe(f)}`),
    ].join("\n\n");
    yield* post(run, cwd, `${path}/reviews`, {
      event: "COMMENT",
      commit_id: target.headSha,
      body,
      comments: inline.map((f) => ({
        path: f.filePath,
        line: f.startLine,
        side: "RIGHT",
        body: describe(f),
      })),
    });
    postedComments = inline.length;
  }
  if (checkThreshold !== "off") {
    const failing = verified.some((f) => priority[f.severity] >= priority[checkThreshold]);
    yield* post(run, cwd, `${root}/statuses/${target.headSha}`, {
      context: "scuttle",
      state: failing ? "failure" : "success",
      description: `${verified.length} verified open findings`,
    });
  }
  return {
    reviewId: review.id,
    prUrl: target.url,
    postedComments,
    postedAt: new Date().toISOString(),
  };
});
