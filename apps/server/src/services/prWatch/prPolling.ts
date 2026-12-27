import type {
  ForgeKind,
  PrCheckItem,
  PrCiLogsResult,
  PrSnapshot,
  PrWatchUntil,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { commandFailure, type CommandRunner } from "../gitForge/processRunner.ts";
import type { GithubHttp } from "./githubHttp.ts";
import { fetchGithubSnapshotHttp, githubCiLogSource, rerunGithubRun } from "./githubPrRead.ts";
import { mergeRisks } from "./mergeRisks.ts";
import { fail, type PrPollingError } from "./prPollingError.ts";
import {
  arr,
  countBy,
  GhPrSchema,
  githubSnapshotFrom,
  nb,
  nid,
  ns,
  opt,
  RawNote,
  selectChecks,
  tailText,
  toCheckStatus,
  toComment,
  toMergeable,
  toState,
} from "./prSnapshotModel.ts";

interface ParsedPrTarget {
  readonly forge: ForgeKind;
  readonly host: string;
  readonly repo: string;
  readonly number: number;
  readonly url: string;
}

export interface PrTarget {
  readonly forge: ForgeKind;
  readonly repo: string;
  readonly number: number;
  readonly cwd?: string | undefined;
  readonly github?: GithubHttp | undefined;
}

export interface CiLogSource {
  readonly key: (check: PrCheckItem) => string | undefined;
  readonly read: (check: PrCheckItem) => Effect.Effect<string | undefined, PrPollingError>;
  readonly fallback: () => Effect.Effect<string, PrPollingError>;
}

export interface PrCiRerunResult {
  readonly repo: string;
  readonly number: number;
  readonly rerunRunIds: ReadonlyArray<string>;
  readonly message: string;
}

interface PrSnapshotDiff {
  readonly wakeReasons: ReadonlyArray<string>;
  readonly shouldSettle: boolean;
}

const PipeSchema = opt(
  Schema.NullOr(
    Schema.Struct({
      id: nid,
      status: opt(ns),
      web_url: opt(ns),
      jobs: arr(
        Schema.Struct({ id: nid, name: Schema.String, status: Schema.String, web_url: opt(ns) }),
      ),
    }),
  ),
);
const GlabMrSchema = Schema.Struct({
  iid: Schema.Number,
  title: Schema.String,
  author: RawNote.fields.author,
  web_url: Schema.String,
  state: Schema.String,
  draft: opt(nb),
  work_in_progress: opt(nb),
  sha: opt(ns),
  diff_refs: opt(Schema.NullOr(Schema.Struct({ head_sha: opt(ns) }))),
  source_branch: Schema.String,
  target_branch: Schema.String,
  merge_status: opt(ns),
  detailed_merge_status: opt(ns),
  has_conflicts: opt(nb),
  head_pipeline: PipeSchema,
  pipeline: PipeSchema,
  updated_at: opt(ns),
  notes: arr(RawNote),
});

const GH_FIELDS =
  "number,author,title,url,state,isDraft,headRefOid,headRefName,baseRefName,mergeable,reviewDecision,statusCheckRollup,comments,reviews,updatedAt";
const NOT_FOUND_OUTPUT = /not found|no pull requests found|no merge requests found|HTTP 404/i;
export const runCli = (runner: CommandRunner, target: PrTarget, argv: ReadonlyArray<string>) =>
  runner(argv, { ...(target.cwd ? { cwd: target.cwd } : {}), timeoutMs: 30_000 });

export const parsePrUrl = (rawUrl: string): ParsedPrTarget | null => {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
  const toTarget = (forge: ForgeKind, repo: string, n: number, suffix: string): ParsedPrTarget => ({
    forge,
    host: url.host.toLowerCase(),
    repo,
    number: n,
    url: `${url.protocol}//${url.host}/${repo}${suffix}`,
  });
  const gh = /^\/([^/]+\/[^/]+)\/pull\/(\d+)(?:\/.*)?$/.exec(path);
  if (gh && Number(gh[2]) > 0)
    return toTarget("github", gh[1]!, Number(gh[2]), `/pull/${Number(gh[2])}`);
  const gl = /^\/(.+?)\/-\/merge_requests\/(\d+)(?:\/.*)?$/.exec(path);
  const repo = gl?.[1]?.replace(/^\/+|\/+$/g, "") ?? "";
  return gl && Number(gl[2]) > 0 && repo.split("/").filter(Boolean).length >= 2
    ? toTarget("gitlab", repo, Number(gl[2]), `/-/merge_requests/${Number(gl[2])}`)
    : null;
};

export const isSamePr = (left: string, right: string): boolean => {
  const [a, b] = [parsePrUrl(left), parsePrUrl(right)];
  return (
    a !== null &&
    b !== null &&
    a.host === b.host &&
    a.number === b.number &&
    a.repo.toLowerCase() === b.repo.toLowerCase()
  );
};

export const runCliJson = <A>(
  runner: CommandRunner,
  target: PrTarget,
  argv: ReadonlyArray<string>,
  schema: Schema.Decoder<A>,
  label: string,
): Effect.Effect<A, PrPollingError> =>
  runCli(runner, target, argv).pipe(
    Effect.flatMap((result) => {
      if (result.exitCode !== 0) {
        const detail = commandFailure(result, `${label} failed`);
        return fail(NOT_FOUND_OUTPUT.test(detail) ? "not-found" : "command-failed", detail);
      }
      return Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(result.stdout).pipe(
        Effect.catch((e) => fail("command-failed", `Invalid ${label}: ${String(e)}`)),
      );
    }),
  );

const fetchGithubSnapshot = (
  runner: CommandRunner,
  target: PrTarget,
): Effect.Effect<PrSnapshot, PrPollingError> =>
  Effect.gen(function* () {
    const pr = yield* runCliJson(
      runner,
      target,
      ["gh", "pr", "view", String(target.number), "-R", target.repo, "--json", GH_FIELDS],
      GhPrSchema,
      `gh pr view ${target.repo}#${target.number}`,
    );
    const inline = yield* runCliJson(
      runner,
      target,
      ["gh", "api", `repos/${target.repo}/pulls/${target.number}/comments`],
      Schema.Array(RawNote),
      "gh api",
    ).pipe(Effect.catch(() => Effect.succeed([])));
    return githubSnapshotFrom(target.repo, pr, inline);
  });

const fetchGitlabSnapshot = (runner: CommandRunner, target: PrTarget) =>
  Effect.gen(function* () {
    const mr = yield* runCliJson(
      runner,
      target,
      ["glab", "mr", "view", String(target.number), "-R", target.repo, "-F", "json"],
      GlabMrSchema,
      `glab mr view ${target.repo}!${target.number}`,
    );
    const pipe = mr.head_pipeline ?? mr.pipeline ?? null;
    const jobs =
      (pipe?.jobs?.length ?? 0) > 0
        ? pipe!.jobs!
        : pipe?.status
          ? [{ id: pipe.id, name: "pipeline", status: pipe.status, web_url: pipe.web_url }]
          : [];
    const checks = jobs.map((j): PrCheckItem => {
      const u = j.status.trim().toUpperCase();
      return {
        name: j.name,
        status: toCheckStatus(u === "CANCELLED" ? "CANCELED" : u),
        conclusion: u,
        ...(j.web_url ? { detailsUrl: j.web_url } : {}),
        ...(j.id !== undefined ? { runId: String(j.id) } : {}),
      };
    });
    return {
      forge: "gitlab",
      repo: target.repo,
      number: mr.iid,
      title: mr.title,
      ...(mr.author?.username ? { author: mr.author.username } : {}),
      url: mr.web_url,
      state: toState(mr.state),
      isDraft: mr.draft === true || mr.work_in_progress === true,
      headSha: mr.diff_refs?.head_sha ?? mr.sha ?? "",
      headBranch: mr.source_branch,
      baseBranch: mr.target_branch,
      mergeable: toMergeable(mr.detailed_merge_status ?? mr.merge_status, mr.has_conflicts),
      ...countBy(checks),
      checks,
      comments: (mr.notes ?? []).map((n, i) => toComment("note", n, i)),
      updatedAt: mr.updated_at ?? new Date().toISOString(),
    } satisfies PrSnapshot;
  });

export const fetchPrSnapshot = (
  runner: CommandRunner,
  target: PrTarget,
): Effect.Effect<PrSnapshot, PrPollingError> =>
  target.forge === "gitlab"
    ? fetchGitlabSnapshot(runner, target)
    : target.github
      ? fetchGithubSnapshotHttp(target.github, target)
      : fetchGithubSnapshot(runner, target);

const cliCiLogSource = (runner: CommandRunner, target: PrTarget): CiLogSource => {
  const isGitlab = target.forge === "gitlab";
  return {
    key: (check) => check.runId,
    read: (check) =>
      runCli(
        runner,
        target,
        isGitlab
          ? ["glab", "ci", "trace", check.runId ?? "", "-R", target.repo]
          : ["gh", "run", "view", check.runId ?? "", "-R", target.repo, "--log-failed"],
      ).pipe(
        Effect.map((result) =>
          result.exitCode === 0 && result.stdout.trim() ? result.stdout : undefined,
        ),
      ),
    fallback: () =>
      runCli(
        runner,
        target,
        isGitlab
          ? ["glab", "ci", "status", "-R", target.repo]
          : ["gh", "pr", "checks", String(target.number), "-R", target.repo],
      ).pipe(
        Effect.map(
          (result) => result.stdout.trim() || result.stderr.trim() || "No CI log output available.",
        ),
      ),
  };
};

export const fetchCiLogs = (
  runner: CommandRunner,
  target: PrTarget,
  opts?: { readonly check?: string; readonly tailLines?: number },
): Effect.Effect<PrCiLogsResult, PrPollingError> =>
  Effect.gen(function* () {
    const tail = opts?.tailLines ?? 200;
    const snapshot = yield* fetchPrSnapshot(runner, target);
    const selected = selectChecks(snapshot.checks, opts?.check);
    if (selected.length === 0) return { repo: target.repo, number: target.number, checks: [] };
    const source =
      target.forge === "github" && target.github
        ? githubCiLogSource(target.github, target, snapshot.checks)
        : cliCiLogSource(runner, target);
    const cache = new Map<string, string>();
    let fallback: string | null = null;
    const checksOut: Array<PrCiLogsResult["checks"][number]> = [];
    for (const item of selected) {
      const key = source.key(item);
      let log = key ? cache.get(key) : undefined;
      if (log === undefined && key) {
        const raw = yield* source.read(item);
        if (raw !== undefined) cache.set(key, (log = tailText(raw, tail)));
      }
      if (log === undefined) {
        fallback ??= tailText(yield* source.fallback(), tail);
        log = fallback;
      }
      checksOut.push({ name: item.name, status: item.status, log });
    }
    return { repo: target.repo, number: target.number, checks: checksOut };
  });

export const rerunFailedChecks = (
  runner: CommandRunner,
  target: PrTarget,
  check?: string,
): Effect.Effect<PrCiRerunResult, PrPollingError> =>
  Effect.gen(function* () {
    const out = (rerunRunIds: ReadonlyArray<string>, message: string): PrCiRerunResult => ({
      repo: target.repo,
      number: target.number,
      rerunRunIds,
      message,
    });
    const selected = selectChecks((yield* fetchPrSnapshot(runner, target)).checks, check);
    if (check && selected.length === 0)
      return yield* fail(
        "not-found",
        `Check "${check}" not found on ${target.repo}#${target.number}.`,
      );
    if (selected.length === 0) return out([], "No failed checks found to rerun.");
    const runOrFail = (argv: ReadonlyArray<string>, label: string) =>
      runCli(runner, target, argv).pipe(
        Effect.flatMap((result) =>
          result.exitCode === 0
            ? Effect.void
            : fail("command-failed", commandFailure(result, label)),
        ),
      );
    if (target.forge === "gitlab") {
      yield* runOrFail(
        ["glab", "ci", "retry", "-R", target.repo],
        `glab ci retry failed for ${target.repo}`,
      );
      return out([], `Retried failed GitLab CI jobs for ${target.repo}!${target.number}.`);
    }
    const runIds = [
      ...new Set(selected.map((c) => c.runId).filter((id): id is string => Boolean(id))),
    ];
    if (runIds.length === 0)
      return yield* fail("invalid", "Failed check(s) have no GitHub Actions runId to rerun.");
    for (const runId of runIds) {
      if (target.github) {
        yield* rerunGithubRun(target.github, target, runId);
        continue;
      }
      yield* runOrFail(
        ["gh", "run", "rerun", runId, "-R", target.repo, "--failed"],
        `gh run rerun failed for run ${runId}`,
      );
    }
    return out(runIds, `Triggered rerun of failed jobs for run(s): ${runIds.join(", ")}.`);
  });

export const diffPrSnapshots = (
  prev: PrSnapshot | undefined,
  next: PrSnapshot,
  until: PrWatchUntil,
): PrSnapshotDiff => {
  const wakeReasons: string[] = [];
  if (next.state === "merged" || next.state === "closed") {
    if (prev === undefined || prev.state !== next.state)
      wakeReasons.push(next.state === "merged" ? "PR merged" : "PR closed");
    return { wakeReasons, shouldSettle: true };
  }
  const headChanged = prev !== undefined && prev.headSha !== next.headSha;
  const prevFailed = headChanged
    ? new Set<string>()
    : new Set((prev?.checks ?? []).filter((c) => c.status === "failed").map((c) => c.name));
  const newlyFailed = next.checks.filter((c) => c.status === "failed" && !prevFailed.has(c.name));
  if (newlyFailed.length > 0)
    wakeReasons.push(`CI check(s) failed: ${newlyFailed.map((c) => c.name).join(", ")}`);
  let reportsConflict = false;
  const allPassed = next.checks.length > 0 && next.pendingChecks === 0 && next.failedChecks === 0;
  if (
    allPassed &&
    (until === "checks" ||
      (prev !== undefined &&
        (prev.checks.length === 0 ||
          prev.pendingChecks > 0 ||
          prev.failedChecks > 0 ||
          headChanged)))
  ) {
    const risks = mergeRisks(next);
    wakeReasons.push(
      risks.length > 0 ? `CI checks are green, but ${risks.join(" and ")}` : "All CI checks passed",
    );
    reportsConflict = next.mergeable === "conflicting";
  }
  const added = prev ? next.comments.filter((c) => !prev.comments.some((p) => p.id === c.id)) : [];
  if (added.length > 0)
    wakeReasons.push(
      `${added.length} new review comment(s) from ${[...new Set(added.map((c) => c.author))].join(", ")}`,
    );
  if (next.mergeable === "conflicting" && prev?.mergeable !== "conflicting" && !reportsConflict)
    wakeReasons.push("PR has merge conflicts");
  return { wakeReasons, shouldSettle: until === "checks" && allPassed };
};
