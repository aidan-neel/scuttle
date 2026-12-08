import type {
  PrActionResult,
  PrMergeInput,
  PrMergeMethod,
  PrMergeResult,
  PrRespondInput,
  PrRespondResult,
  PrReviewInput,
  PrReviewLineComment,
  PrSnapshot,
  PrUpdateInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { type GithubHttp, githubGraphql } from "../prWatch/githubHttp.ts";
import { fetchPrSnapshot, type PrTarget, runCli } from "../prWatch/prPolling.ts";
import { fail, type PrPollingError } from "../prWatch/prPollingError.ts";
import {
  commentOverHttp,
  editOverHttp,
  mergeOverHttp,
  reviewOverHttp,
  setReadyOverHttp,
} from "./githubPrMutationsHttp.ts";
import { commandFailure, type CommandRunner } from "./processRunner.ts";
import { gitlabMrPath } from "./pullRequestSections.ts";

type MutationTarget = PrTarget & { readonly url: string };

const RESOLVE_MUTATION = `mutation($threadId:ID!){resolveReviewThread(input:{threadId:$threadId}){thread{isResolved}}}`;
const UNRESOLVE_MUTATION = `mutation($threadId:ID!){unresolveReviewThread(input:{threadId:$threadId}){thread{isResolved}}}`;
const REPLY_MUTATION = `mutation($threadId:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$threadId,body:$body}){comment{id}}}`;

export const headMatches = (actual: string, expected: string): boolean => {
  const want = expected.trim().toLowerCase();
  return want.length >= 7 && actual.length > 0 && actual.toLowerCase().startsWith(want);
};

const label = (target: PrTarget) =>
  `${target.repo}${target.forge === "gitlab" ? "!" : "#"}${target.number}`;

const requireHead = (snapshot: PrSnapshot, target: PrTarget, expected: string) =>
  headMatches(snapshot.headSha, expected)
    ? Effect.succeed(snapshot.headSha)
    : fail(
        "conflict",
        `The head of ${label(target)} is now ${snapshot.headSha || "unknown"}, not ${expected}. Read the PR again and review the new commits first.`,
      );

const requireOpen = (snapshot: PrSnapshot, target: PrTarget) =>
  snapshot.state === "open"
    ? Effect.void
    : fail("invalid", `${label(target)} is already ${snapshot.state}.`);

const runOrFail = (runner: CommandRunner, target: PrTarget, argv: ReadonlyArray<string>) =>
  runCli(runner, target, argv).pipe(
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.succeed(result.stdout)
        : fail("command-failed", commandFailure(result, `${argv.slice(0, 3).join(" ")} failed`)),
    ),
  );

const viaForge = (
  runner: CommandRunner,
  target: PrTarget,
  argv: ReadonlyArray<string>,
  overHttp: (http: GithubHttp) => Effect.Effect<unknown, PrPollingError>,
): Effect.Effect<void, PrPollingError> =>
  target.forge === "github" && target.github
    ? Effect.asVoid(overHttp(target.github))
    : Effect.asVoid(runOrFail(runner, target, argv));

const done = (target: MutationTarget, message: string): PrActionResult => ({
  repo: target.repo,
  number: target.number,
  url: target.url,
  message,
});

const mergeArgv = (
  target: PrTarget,
  method: PrMergeMethod,
  headSha: string,
  auto: boolean,
): ReadonlyArray<string> => {
  const id = String(target.number);
  if (target.forge === "gitlab") {
    const methodFlag = method === "squash" ? ["--squash"] : method === "rebase" ? ["--rebase"] : [];
    return [
      "glab",
      "mr",
      "merge",
      id,
      "-R",
      target.repo,
      "--yes",
      "--sha",
      headSha,
      `--auto-merge=${auto}`,
      ...methodFlag,
    ];
  }
  return [
    "gh",
    "pr",
    "merge",
    id,
    "-R",
    target.repo,
    `--${method}`,
    "--match-head-commit",
    headSha,
    ...(auto ? ["--auto"] : []),
  ];
};

export const mergePullRequest = (
  runner: CommandRunner,
  target: MutationTarget,
  input: PrMergeInput,
): Effect.Effect<PrMergeResult, PrPollingError> =>
  Effect.gen(function* () {
    const snapshot = yield* fetchPrSnapshot(runner, target);
    yield* requireOpen(snapshot, target);
    const headSha = yield* requireHead(snapshot, target, input.expectedHeadSha);
    const auto = input.auto === true;
    if (snapshot.isDraft) {
      return yield* fail("invalid", `${label(target)} is a draft. Mark it ready before merging.`);
    }
    if (snapshot.mergeable === "conflicting") {
      return yield* fail(
        "invalid",
        `${label(target)} conflicts with ${snapshot.baseBranch}. Resolve the conflicts first.`,
      );
    }
    const method = input.method ?? "squash";
    yield* viaForge(runner, target, mergeArgv(target, method, headSha, auto), (http) =>
      mergeOverHttp(http, target, method, headSha, auto),
    );
    return {
      repo: target.repo,
      number: target.number,
      url: snapshot.url,
      method,
      headSha,
      state: auto ? "auto-merge" : "merged",
      message: auto
        ? `Auto-merge is on for ${label(target)}. It merges once required checks pass.`
        : `Merged ${label(target)} with ${method}.`,
    };
  });

export const updatePullRequest = (
  runner: CommandRunner,
  target: MutationTarget,
  input: PrUpdateInput,
): Effect.Effect<PrActionResult, PrPollingError> =>
  Effect.gen(function* () {
    const edits = [
      ...(input.title !== undefined ? ["--title", input.title] : []),
      ...(input.body !== undefined
        ? [target.forge === "gitlab" ? "--description" : "--body", input.body]
        : []),
    ];
    if (edits.length === 0 && input.ready === undefined) {
      return yield* fail("invalid", "Pass title, body, or ready to update a pull request.");
    }
    const id = String(target.number);
    if (target.forge === "gitlab") {
      const readyFlag = input.ready === undefined ? [] : [input.ready ? "--ready" : "--draft"];
      yield* runOrFail(runner, target, [
        "glab",
        "mr",
        "update",
        id,
        "-R",
        target.repo,
        ...edits,
        ...readyFlag,
      ]);
      return done(target, `Updated ${label(target)}.`);
    }
    if (edits.length > 0) {
      yield* viaForge(
        runner,
        target,
        ["gh", "pr", "edit", id, "-R", target.repo, ...edits],
        (http) =>
          editOverHttp(http, target, {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.body !== undefined ? { body: input.body } : {}),
          }),
      );
    }
    const ready = input.ready;
    if (ready !== undefined) {
      yield* viaForge(
        runner,
        target,
        ["gh", "pr", "ready", id, "-R", target.repo, ...(ready ? [] : ["--undo"])],
        (http) => setReadyOverHttp(http, target, ready),
      );
    }
    return done(target, `Updated ${label(target)}.`);
  });

const graphql = (
  runner: CommandRunner,
  target: PrTarget,
  query: string,
  vars: Record<string, string>,
) =>
  viaForge(
    runner,
    target,
    [
      "gh",
      "api",
      "graphql",
      "-f",
      `query=${query}`,
      ...Object.entries(vars).flatMap(([key, value]) => ["-f", `${key}=${value}`]),
    ],
    (http) => githubGraphql(http, query, vars, "Updating the review thread"),
  );

const replyToThread = (runner: CommandRunner, target: PrTarget, threadId: string, body: string) =>
  target.forge === "gitlab"
    ? runOrFail(runner, target, [
        "glab",
        "api",
        "-X",
        "POST",
        `${gitlabMrPath(target)}/discussions/${encodeURIComponent(threadId)}/notes`,
        "-f",
        `body=${body}`,
      ])
    : graphql(runner, target, REPLY_MUTATION, { threadId, body });

const setThreadResolved = (
  runner: CommandRunner,
  target: PrTarget,
  threadId: string,
  resolved: boolean,
) =>
  target.forge === "gitlab"
    ? runOrFail(runner, target, [
        "glab",
        "api",
        "-X",
        "PUT",
        `${gitlabMrPath(target)}/discussions/${encodeURIComponent(threadId)}`,
        "-F",
        `resolved=${resolved}`,
      ])
    : graphql(runner, target, resolved ? RESOLVE_MUTATION : UNRESOLVE_MUTATION, { threadId });

const commentOnPr = (runner: CommandRunner, target: PrTarget, body: string) =>
  target.forge === "gitlab"
    ? runOrFail(runner, target, [
        "glab",
        "mr",
        "note",
        String(target.number),
        "-R",
        target.repo,
        "-m",
        body,
      ])
    : viaForge(
        runner,
        target,
        ["gh", "pr", "comment", String(target.number), "-R", target.repo, "--body", body],
        (http) => commentOverHttp(http, target, body),
      );

export const respondToPullRequest = (
  runner: CommandRunner,
  target: MutationTarget,
  input: PrRespondInput,
): Effect.Effect<PrRespondResult, PrPollingError> =>
  Effect.gen(function* () {
    const threadId = input.reviewThreadId;
    if (input.body === undefined && input.resolved === undefined) {
      return yield* fail("invalid", "Pass body to reply, resolved to change a thread, or both.");
    }
    if (threadId === undefined) {
      if (input.resolved !== undefined || input.body === undefined) {
        return yield* fail("invalid", "Resolving needs reviewThreadId from scuttle_pr_read.");
      }
      yield* commentOnPr(runner, target, input.body);
      return { ...done(target, `Commented on ${label(target)}.`), replied: true, resolved: null };
    }
    if (input.body !== undefined) yield* replyToThread(runner, target, threadId, input.body);
    if (input.resolved !== undefined) {
      yield* setThreadResolved(runner, target, threadId, input.resolved);
    }
    const verbs = [
      ...(input.body !== undefined ? ["replied to"] : []),
      ...(input.resolved === undefined ? [] : [input.resolved ? "resolved" : "reopened"]),
    ];
    return {
      ...done(target, `${verbs.join(" and ")} thread ${threadId} on ${label(target)}.`),
      replied: input.body !== undefined,
      resolved: input.resolved ?? null,
    };
  });

export const reviewCommentFields = (
  comments: ReadonlyArray<PrReviewLineComment>,
): ReadonlyArray<string> =>
  comments.flatMap((comment) => [
    "-f",
    `comments[][path]=${comment.path}`,
    "-F",
    `comments[][line]=${comment.line}`,
    "-f",
    `comments[][side]=${comment.side === "old" ? "LEFT" : "RIGHT"}`,
    ...(comment.startLine !== undefined && comment.startLine < comment.line
      ? ["-F", `comments[][start_line]=${comment.startLine}`]
      : []),
    "-f",
    `comments[][body]=${comment.body}`,
  ]);

export const reviewPullRequest = (
  runner: CommandRunner,
  target: MutationTarget,
  input: PrReviewInput,
): Effect.Effect<PrActionResult, PrPollingError> =>
  Effect.gen(function* () {
    const body = input.body?.trim() ?? "";
    const comments = input.comments ?? [];
    if (input.event === "APPROVE" && input.expectedHeadSha === undefined) {
      return yield* fail(
        "invalid",
        "Approving needs expectedHeadSha (headSha in scuttle_pr_read).",
      );
    }
    if (input.event !== "APPROVE" && body.length === 0 && comments.length === 0) {
      return yield* fail("invalid", "A COMMENT or REQUEST_CHANGES review needs a body.");
    }
    const snapshot = yield* fetchPrSnapshot(runner, target);
    yield* requireOpen(snapshot, target);
    const headSha =
      input.expectedHeadSha === undefined
        ? snapshot.headSha
        : yield* requireHead(snapshot, target, input.expectedHeadSha);
    const verdict = input.event.toLowerCase().replace("_", " ");
    if (target.forge === "gitlab") {
      if (input.event === "REQUEST_CHANGES" || comments.length > 0) {
        return yield* fail(
          "invalid",
          "GitLab reviews here support APPROVE and COMMENT without line comments.",
        );
      }
      if (input.event === "APPROVE") {
        yield* runOrFail(runner, target, [
          "glab",
          "mr",
          "approve",
          String(target.number),
          "-R",
          target.repo,
          "--sha",
          headSha,
        ]);
      }
      if (body.length > 0) yield* commentOnPr(runner, target, body);
      return done(target, `Submitted ${verdict} review on ${label(target)}.`);
    }
    const argv = [
      "gh",
      "api",
      "-X",
      "POST",
      `repos/${target.repo}/pulls/${target.number}/reviews`,
      "-f",
      `event=${input.event}`,
      "-f",
      `commit_id=${headSha}`,
      ...(body.length > 0 ? ["-f", `body=${body}`] : []),
      ...reviewCommentFields(comments),
    ];
    yield* viaForge(runner, target, argv, (http) =>
      reviewOverHttp(http, target, { event: input.event, headSha, body, comments }),
    );
    return done(target, `Submitted ${verdict} review on ${label(target)}.`);
  });
