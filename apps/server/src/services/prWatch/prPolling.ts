import { omitUndefined } from "@scuttle/shared/object";
import type {
  ForgeKind,
  PrCheckItem,
  PrCheckStatus,
  PrCiLogsResult,
  PrCommentItem,
  PrSnapshot,
  PrWatchUntil,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { commandFailure, type CommandRunner } from "../gitForge/processRunner.ts";
import { cleanCommentBody } from "./prCommentBody.ts";

type PrPollingErrorReason = "invalid" | "not-found" | "conflict" | "command-failed";

export class PrPollingError extends Schema.TaggedError<PrPollingError>()("PrPollingError", {
  reason: Schema.Literals(["invalid", "not-found", "conflict", "command-failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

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

const opt = Schema.optionalKey;
const ns = Schema.NullOr(Schema.String);
const nb = Schema.NullOr(Schema.Boolean);
const nn = Schema.NullOr(Schema.Number);
const nid = opt(Schema.Union([Schema.String, Schema.Number]));
const arr = <S extends Schema.Top>(s: S) => opt(Schema.NullOr(Schema.Array(s)));
const user = opt(
  Schema.NullOr(Schema.Struct({ login: opt(ns), username: opt(ns), name: opt(ns) })),
);
const RawNote = Schema.Struct({
  id: nid,
  author: user,
  user,
  body: opt(ns),
  state: opt(ns),
  url: opt(ns),
  html_url: opt(ns),
  path: opt(ns),
  line: opt(nn),
  original_line: opt(nn),
  createdAt: opt(ns),
  submittedAt: opt(ns),
  created_at: opt(ns),
  resolved: opt(nb),
});
const GhPrSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  state: Schema.String,
  isDraft: opt(Schema.Boolean),
  headRefOid: opt(ns),
  headRefName: Schema.String,
  baseRefName: Schema.String,
  mergeable: opt(ns),
  reviewDecision: opt(ns),
  updatedAt: opt(ns),
  statusCheckRollup: arr(
    Schema.Struct({
      name: opt(ns),
      context: opt(ns),
      status: opt(ns),
      conclusion: opt(ns),
      state: opt(ns),
      detailsUrl: opt(ns),
      targetUrl: opt(ns),
    }),
  ),
  comments: arr(RawNote),
  reviews: arr(RawNote),
});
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
  "number,title,url,state,isDraft,headRefOid,headRefName,baseRefName,mergeable,reviewDecision,statusCheckRollup,comments,reviews,updatedAt";
const FAIL_TOKENS = new Set(
  "CANCELLED,FAILURE,FAILED,TIMED_OUT,STARTUP_FAILURE,ACTION_REQUIRED,ERROR,STALE".split(","),
);
const NOT_FOUND_OUTPUT = /not found|no pull requests found|no merge requests found|HTTP 404/i;
export const fail = (reason: PrPollingErrorReason, detail: string) =>
  Effect.fail(new PrPollingError({ reason, detail }));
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

const toCheckStatus = (tok: string, completed = false): PrCheckStatus => {
  if (tok === "SUCCESS" || tok === "PASSED") return "passed";
  if (tok === "SKIPPED") return "skipped";
  if (FAIL_TOKENS.has(tok)) return "failed";
  return tok === "NEUTRAL" || tok === "CANCELED" || tok === "MANUAL" || (!tok && completed)
    ? "neutral"
    : "pending";
};

const toState = (raw: string): PrSnapshot["state"] => {
  const u = raw.trim().toUpperCase();
  return u === "MERGED" ? "merged" : u === "OPEN" || u === "OPENED" ? "open" : "closed";
};

const toMergeable = (
  raw: string | null | undefined,
  conflicts?: boolean | null,
): PrSnapshot["mergeable"] => {
  const u = (raw ?? "").trim().toUpperCase();
  if (conflicts === true || u === "CONFLICTING" || u === "CANNOT_BE_MERGED" || u === "CONFLICT")
    return "conflicting";
  return u === "MERGEABLE" || u === "CAN_BE_MERGED" ? "mergeable" : "unknown";
};

const tailText = (raw: string, lines: number): string =>
  raw
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .slice(-Math.max(1, Math.floor(lines)))
    .join("\n");

const toComment = (
  prefix: string,
  note: typeof RawNote.Type,
  idx: number,
  fallbackBody = "",
): PrCommentItem => {
  const actor = note.author ?? note.user;
  const line = note.line ?? note.original_line ?? undefined;
  const url = note.url ?? note.html_url ?? undefined;
  return {
    id: `${prefix}:${note.id ?? idx}`,
    author: actor?.login?.trim() || actor?.username?.trim() || actor?.name?.trim() || "unknown",
    body: cleanCommentBody(note.body ?? "") || fallbackBody,
    createdAt: note.createdAt ?? note.submittedAt ?? note.created_at ?? "",
    ...omitUndefined({ path: note.path || undefined, line, url: url || undefined }),
    ...(typeof note.resolved === "boolean" ? { resolved: note.resolved } : {}),
  };
};

const countBy = (checks: ReadonlyArray<PrCheckItem>) => ({
  passedChecks: checks.filter((c) => c.status === "passed").length,
  failedChecks: checks.filter((c) => c.status === "failed").length,
  pendingChecks: checks.filter((c) => c.status === "pending").length,
});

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
    const checks = (pr.statusCheckRollup ?? []).map((item): PrCheckItem => {
      const tok = (item.state != null && item.name == null ? item.state : (item.conclusion ?? ""))
        .trim()
        .toUpperCase();
      const detailsUrl = item.detailsUrl ?? item.targetUrl ?? undefined;
      const runId = detailsUrl ? /\/actions\/runs\/(\d+)/.exec(detailsUrl)?.[1] : undefined;
      return {
        name: item.name?.trim() || item.context?.trim() || "check",
        status: toCheckStatus(tok, item.status?.trim().toUpperCase() === "COMPLETED"),
        ...omitUndefined({
          conclusion: tok || undefined,
          detailsUrl: detailsUrl || undefined,
          runId: runId || undefined,
        }),
      };
    });
    const comments = [
      ...(pr.comments ?? []).map((c, i) => toComment("comment", c, i)),
      ...(pr.reviews ?? [])
        .filter((r) => (r.body?.trim().length ?? 0) > 0 || r.state === "CHANGES_REQUESTED")
        .map((r, i) => toComment("review", r, i, `[${r.state ?? "REVIEW"}]`)),
      ...inline.map((c, i) => toComment("inline", c, i)),
    ].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      forge: "github",
      repo: target.repo,
      number: pr.number,
      title: pr.title,
      url: pr.url,
      state: toState(pr.state),
      isDraft: pr.isDraft === true,
      headSha: pr.headRefOid ?? "",
      headBranch: pr.headRefName,
      baseBranch: pr.baseRefName,
      mergeable: toMergeable(pr.mergeable),
      ...(pr.reviewDecision ? { reviewDecision: pr.reviewDecision } : {}),
      ...countBy(checks),
      checks,
      comments,
      updatedAt: pr.updatedAt ?? new Date().toISOString(),
    };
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
    : fetchGithubSnapshot(runner, target);

const selectChecks = (
  checks: ReadonlyArray<PrCheckItem>,
  filter?: string,
): ReadonlyArray<PrCheckItem> => {
  if (!filter?.trim()) return checks.filter((c) => c.status === "failed");
  const needle = filter.trim().toLowerCase();
  const exact = checks.filter((c) => c.name.toLowerCase() === needle);
  return exact.length > 0 ? exact : checks.filter((c) => c.name.toLowerCase().includes(needle));
};

export const fetchCiLogs = (
  runner: CommandRunner,
  target: PrTarget,
  opts?: { readonly check?: string; readonly tailLines?: number },
): Effect.Effect<PrCiLogsResult, PrPollingError> =>
  Effect.gen(function* () {
    const tail = opts?.tailLines ?? 200;
    const selected = selectChecks((yield* fetchPrSnapshot(runner, target)).checks, opts?.check);
    if (selected.length === 0) return { repo: target.repo, number: target.number, checks: [] };
    const cache = new Map<string, string>();
    let fallback: string | null = null;
    const checksOut: Array<PrCiLogsResult["checks"][number]> = [];
    const isGitlab = target.forge === "gitlab";
    for (const item of selected) {
      let log = item.runId ? cache.get(item.runId) : undefined;
      if (log === undefined && item.runId) {
        const argv = isGitlab
          ? ["glab", "ci", "trace", item.runId, "-R", target.repo]
          : ["gh", "run", "view", item.runId, "-R", target.repo, "--log-failed"];
        const result = yield* runCli(runner, target, argv);
        if (result.exitCode === 0 && result.stdout.trim())
          cache.set(item.runId, (log = tailText(result.stdout, tail)));
      }
      if (log === undefined) {
        if (fallback === null) {
          const argv = isGitlab
            ? ["glab", "ci", "status", "-R", target.repo]
            : ["gh", "pr", "checks", String(target.number), "-R", target.repo];
          const result = yield* runCli(runner, target, argv);
          fallback = tailText(
            result.stdout.trim() || result.stderr.trim() || "No CI log output available.",
            tail,
          );
        }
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
    for (const runId of runIds)
      yield* runOrFail(
        ["gh", "run", "rerun", runId, "-R", target.repo, "--failed"],
        `gh run rerun failed for run ${runId}`,
      );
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
  const allPassed = next.checks.length > 0 && next.pendingChecks === 0 && next.failedChecks === 0;
  if (
    allPassed &&
    prev !== undefined &&
    (prev.pendingChecks > 0 || prev.failedChecks > 0 || headChanged)
  )
    wakeReasons.push("All CI checks passed");
  const added = prev ? next.comments.filter((c) => !prev.comments.some((p) => p.id === c.id)) : [];
  if (added.length > 0)
    wakeReasons.push(
      `${added.length} new review comment(s) from ${[...new Set(added.map((c) => c.author))].join(", ")}`,
    );
  if (next.mergeable === "conflicting" && prev?.mergeable !== "conflicting")
    wakeReasons.push("PR has merge conflicts");
  return { wakeReasons, shouldSettle: until === "checks" && allPassed };
};
