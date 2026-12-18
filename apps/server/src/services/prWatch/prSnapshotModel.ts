import { omitUndefined } from "@scuttle/shared/object";
import type { PrCheckItem, PrCheckStatus, PrCommentItem, PrSnapshot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { cleanCommentBody } from "./prCommentBody.ts";

export const opt = Schema.optionalKey;
export const ns = Schema.NullOr(Schema.String);
export const nb = Schema.NullOr(Schema.Boolean);
const nn = Schema.NullOr(Schema.Number);
export const nid = opt(Schema.Union([Schema.String, Schema.Number]));
export const arr = <S extends Schema.Top>(s: S) => opt(Schema.NullOr(Schema.Array(s)));
const user = opt(
  Schema.NullOr(Schema.Struct({ login: opt(ns), username: opt(ns), name: opt(ns) })),
);

export const RawNote = Schema.Struct({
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
export type RawNote = typeof RawNote.Type;

export const CheckContext = Schema.Struct({
  name: opt(ns),
  context: opt(ns),
  status: opt(ns),
  conclusion: opt(ns),
  state: opt(ns),
  detailsUrl: opt(ns),
  targetUrl: opt(ns),
});

export const GhPrSchema = Schema.Struct({
  number: Schema.Number,
  author: user,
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
  statusCheckRollup: arr(CheckContext),
  comments: arr(RawNote),
  reviews: arr(RawNote),
});
export type GhPr = typeof GhPrSchema.Type;

const FAIL_TOKENS = new Set(
  "CANCELLED,FAILURE,FAILED,TIMED_OUT,STARTUP_FAILURE,ACTION_REQUIRED,ERROR,STALE".split(","),
);

export const toCheckStatus = (tok: string, completed = false): PrCheckStatus => {
  if (tok === "SUCCESS" || tok === "PASSED") return "passed";
  if (tok === "SKIPPED") return "skipped";
  if (FAIL_TOKENS.has(tok)) return "failed";
  return tok === "NEUTRAL" || tok === "CANCELED" || tok === "MANUAL" || (!tok && completed)
    ? "neutral"
    : "pending";
};

export const toState = (raw: string): PrSnapshot["state"] => {
  const u = raw.trim().toUpperCase();
  return u === "MERGED" ? "merged" : u === "OPEN" || u === "OPENED" ? "open" : "closed";
};

export const toMergeable = (
  raw: string | null | undefined,
  conflicts?: boolean | null,
): PrSnapshot["mergeable"] => {
  const u = (raw ?? "").trim().toUpperCase();
  if (conflicts === true || u === "CONFLICTING" || u === "CANNOT_BE_MERGED" || u === "CONFLICT")
    return "conflicting";
  return u === "MERGEABLE" || u === "CAN_BE_MERGED" ? "mergeable" : "unknown";
};

export const tailText = (raw: string, lines: number): string =>
  raw
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .slice(-Math.max(1, Math.floor(lines)))
    .join("\n");

export const toComment = (
  prefix: string,
  note: RawNote,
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

export const countBy = (checks: ReadonlyArray<PrCheckItem>) => ({
  passedChecks: checks.filter((c) => c.status === "passed").length,
  failedChecks: checks.filter((c) => c.status === "failed").length,
  pendingChecks: checks.filter((c) => c.status === "pending").length,
});

export const selectChecks = (
  checks: ReadonlyArray<PrCheckItem>,
  filter?: string,
): ReadonlyArray<PrCheckItem> => {
  if (!filter?.trim()) return checks.filter((c) => c.status === "failed");
  const needle = filter.trim().toLowerCase();
  const exact = checks.filter((c) => c.name.toLowerCase() === needle);
  return exact.length > 0 ? exact : checks.filter((c) => c.name.toLowerCase().includes(needle));
};

const toGithubCheck = (item: typeof CheckContext.Type): PrCheckItem => {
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
};

export const githubSnapshotFrom = (
  repo: string,
  pr: GhPr,
  inline: ReadonlyArray<RawNote>,
): PrSnapshot => {
  const checks = (pr.statusCheckRollup ?? []).map(toGithubCheck);
  const comments = [
    ...(pr.comments ?? []).map((c, i) => toComment("comment", c, i)),
    ...(pr.reviews ?? [])
      .filter((r) => (r.body?.trim().length ?? 0) > 0 || r.state === "CHANGES_REQUESTED")
      .map((r, i) => toComment("review", r, i, `[${r.state ?? "REVIEW"}]`)),
    ...inline.map((c, i) => toComment("inline", c, i)),
  ].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  return {
    forge: "github",
    repo,
    number: pr.number,
    title: pr.title,
    ...(pr.author?.login ? { author: pr.author.login } : {}),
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
};
