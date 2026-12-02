import * as Schema from "effect/Schema";
import type { RawForgeResponse } from "../gitForge/forgeRaw.ts";
import { forgeErrorMessage } from "../gitForge/forgeHttp.ts";

const MAX_TITLE = 1_000;
const MAX_BODY = 100_000;
const MAX_LABELS = 100;
const MAX_LABEL = 200;

export interface RemoteIssue {
  readonly number: number;
  readonly nodeId: string;
  readonly title: string;
  readonly body: string;
  readonly labels: ReadonlyArray<string>;
  readonly state: "open" | "closed";
  readonly stateReason: string | null;
  readonly htmlUrl: string;
  readonly updatedAt: string;
  readonly isPullRequest: boolean;
}

const WireIssue = Schema.Struct({
  number: Schema.Number,
  node_id: Schema.String,
  title: Schema.String,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  html_url: Schema.String,
  state: Schema.String,
  state_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updated_at: Schema.String,
  labels: Schema.Array(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
  pull_request: Schema.optionalKey(Schema.Unknown),
});

const decodeWireIssue = Schema.decodeUnknownOption(WireIssue);

const clean = (text: string, max: number): string => text.replaceAll("\u0000", "").slice(0, max);

export const parseRemoteIssue = (value: unknown): RemoteIssue | null => {
  const decoded = decodeWireIssue(value);
  if (decoded._tag !== "Some") return null;
  const wire = decoded.value;
  if (!Number.isInteger(wire.number) || wire.number <= 0) return null;
  const labels = wire.labels
    .map((label) => clean(typeof label === "string" ? label : label.name, MAX_LABEL))
    .filter((label) => label.length > 0)
    .slice(0, MAX_LABELS);
  return {
    number: wire.number,
    nodeId: wire.node_id,
    title: clean(wire.title, MAX_TITLE),
    body: clean(wire.body ?? "", MAX_BODY),
    labels,
    state: wire.state === "closed" ? "closed" : "open",
    stateReason: wire.state_reason ?? null,
    htmlUrl: wire.html_url,
    updatedAt: wire.updated_at,
    isPullRequest: wire.pull_request !== undefined,
  };
};

export const parseIssuePage = (
  body: unknown,
): { readonly issues: ReadonlyArray<RemoteIssue>; readonly skipped: number } | null => {
  if (!Array.isArray(body)) return null;
  const issues: RemoteIssue[] = [];
  let skipped = 0;
  for (const item of body) {
    const issue = parseRemoteIssue(item);
    if (issue === null) skipped += 1;
    else issues.push(issue);
  }
  return { issues, skipped };
};

export const hasNextPage = (headers: Readonly<Record<string, string>>): boolean =>
  /<[^>]+>;\s*rel="next"/.test(headers.link ?? "");

export type FailureCode =
  | "rate-limited"
  | "not-found"
  | "forbidden"
  | "issues-disabled"
  | "network"
  | "server"
  | "invalid-response";

export interface Failure {
  readonly code: FailureCode;
  readonly detail: string;
  readonly loginExpired: boolean;
  readonly retryAtMs: number | null;
}

const num = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

export const rateRetryAtMs = (
  headers: Readonly<Record<string, string>>,
  nowMs: number,
): number | null => {
  const retryAfter = num(headers["retry-after"]);
  if (retryAfter !== null) return nowMs + Math.max(1, retryAfter) * 1_000;
  const reset = num(headers["x-ratelimit-reset"]);
  if (reset !== null && num(headers["x-ratelimit-remaining"]) === 0) return reset * 1_000;
  return null;
};

export const lowRateLimit = (
  headers: Readonly<Record<string, string>>,
  nowMs: number,
): number | null => {
  const remaining = num(headers["x-ratelimit-remaining"]);
  const reset = num(headers["x-ratelimit-reset"]);
  if (remaining !== null && reset !== null && remaining <= 10)
    return Math.max(nowMs, reset * 1_000);
  return null;
};

export const classifyFailure = (
  response: RawForgeResponse,
  slug: string,
  host: string,
  nowMs: number,
): Failure => {
  const message = forgeErrorMessage(response.body) ?? `HTTP ${response.status}`;
  const { status } = response;
  if (status === 401) {
    return {
      code: "forbidden",
      detail: `GitHub rejected the login for ${host}. Run \`gh auth login\` or reconnect GitHub in Settings → Git.`,
      loginExpired: true,
      retryAtMs: null,
    };
  }
  const retryAtMs = rateRetryAtMs(response.headers, nowMs);
  if (
    status === 429 ||
    (status === 403 && (retryAtMs !== null || /rate limit|abuse/i.test(message)))
  ) {
    return {
      code: "rate-limited",
      detail: "GitHub rate limit reached. Sync resumes by itself when the limit resets.",
      loginExpired: false,
      retryAtMs: retryAtMs ?? nowMs + 60_000,
    };
  }
  if (status === 403) {
    return {
      code: "forbidden",
      detail: `GitHub refused access to ${slug}: ${message}. Check that the logged-in account can read this repository's issues.`,
      loginExpired: false,
      retryAtMs: null,
    };
  }
  if (status === 404) {
    return {
      code: "not-found",
      detail: `${slug} was not found on ${host}, or the logged-in account cannot see it. Check the remote URL, or log in with an account that has access.`,
      loginExpired: false,
      retryAtMs: null,
    };
  }
  if (status === 410) {
    return {
      code: "issues-disabled",
      detail: `Issues are turned off for ${slug}. Enable them in the repository settings, or turn off GitHub sync for this project.`,
      loginExpired: false,
      retryAtMs: null,
    };
  }
  if (status >= 500 || status === 0) {
    return {
      code: status === 0 ? "network" : "server",
      detail: `GitHub did not respond cleanly (${message}). Sync retries by itself.`,
      loginExpired: false,
      retryAtMs: null,
    };
  }
  return {
    code: "invalid-response",
    detail: `GitHub returned an unexpected response (${message}).`,
    loginExpired: false,
    retryAtMs: null,
  };
};
