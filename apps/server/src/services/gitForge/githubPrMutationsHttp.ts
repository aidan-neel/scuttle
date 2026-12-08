import type { PrMergeMethod, PrReviewEvent, PrReviewLineComment } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type GithubHttp,
  githubGraphql,
  githubJson,
  githubPullPath,
  githubRepoPath,
  githubRest,
} from "../prWatch/githubHttp.ts";
import type { PrTarget } from "../prWatch/prPolling.ts";

const AUTO_MERGE_MUTATION = `mutation($id:ID!,$method:PullRequestMergeMethod!,$head:GitObjectID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:$method,expectedHeadOid:$head}){pullRequest{number}}}`;
const READY_MUTATION = `mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}`;
const DRAFT_MUTATION = `mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{isDraft}}}`;

const PullNode = Schema.Struct({ node_id: Schema.String });

const pullNodeId = (http: GithubHttp, target: PrTarget) =>
  githubJson(http, "GET", githubPullPath(target), PullNode, "Reading the pull request").pipe(
    Effect.map((pull) => pull.node_id),
  );

export const mergeOverHttp = (
  http: GithubHttp,
  target: PrTarget,
  method: PrMergeMethod,
  headSha: string,
  auto: boolean,
) =>
  auto
    ? pullNodeId(http, target).pipe(
        Effect.flatMap((id) =>
          githubGraphql(
            http,
            AUTO_MERGE_MUTATION,
            { id, method: method.toUpperCase(), head: headSha },
            "Enabling auto-merge",
          ),
        ),
      )
    : githubRest(http, "PUT", `${githubPullPath(target)}/merge`, "Merging the pull request", {
        merge_method: method,
        sha: headSha,
      });

export const editOverHttp = (
  http: GithubHttp,
  target: PrTarget,
  fields: { readonly title?: string; readonly body?: string },
) => githubRest(http, "PATCH", githubPullPath(target), "Editing the pull request", fields);

export const setReadyOverHttp = (http: GithubHttp, target: PrTarget, ready: boolean) =>
  pullNodeId(http, target).pipe(
    Effect.flatMap((id) =>
      githubGraphql(
        http,
        ready ? READY_MUTATION : DRAFT_MUTATION,
        { id },
        ready ? "Marking the pull request ready" : "Converting the pull request to draft",
      ),
    ),
  );

export const commentOverHttp = (http: GithubHttp, target: PrTarget, body: string) =>
  githubRest(
    http,
    "POST",
    `${githubRepoPath(target.repo)}/issues/${target.number}/comments`,
    "Commenting on the pull request",
    { body },
  );

const reviewComment = (comment: PrReviewLineComment) => ({
  path: comment.path,
  line: comment.line,
  side: comment.side === "old" ? "LEFT" : "RIGHT",
  ...(comment.startLine !== undefined && comment.startLine < comment.line
    ? { start_line: comment.startLine }
    : {}),
  body: comment.body,
});

export const reviewOverHttp = (
  http: GithubHttp,
  target: PrTarget,
  review: {
    readonly event: PrReviewEvent;
    readonly headSha: string;
    readonly body: string;
    readonly comments: ReadonlyArray<PrReviewLineComment>;
  },
) =>
  githubRest(http, "POST", `${githubPullPath(target)}/reviews`, "Submitting the review", {
    event: review.event,
    commit_id: review.headSha,
    ...(review.body.length > 0 ? { body: review.body } : {}),
    ...(review.comments.length > 0 ? { comments: review.comments.map(reviewComment) } : {}),
  });
