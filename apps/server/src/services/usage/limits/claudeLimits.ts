import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import type { UsageLimitWindow } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  isoFromEpochSeconds,
  isoFromString,
  type LimitProbe,
  makeLimitWindow,
  SESSION_MINUTES,
  unavailable,
  WEEK_MINUTES,
} from "./limitWindows.ts";

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

const CLAUDE_WINDOWS = {
  five_hour: { minutes: SESSION_MINUTES, label: "5h" },
  seven_day: { minutes: WEEK_MINUTES, label: "7d" },
  seven_day_opus: { minutes: WEEK_MINUTES, label: "7d · Opus", models: ["opus"] },
  seven_day_sonnet: { minutes: WEEK_MINUTES, label: "7d · Sonnet", models: ["sonnet"] },
} as const;

type ClaudeWindowId = keyof typeof CLAUDE_WINDOWS;

const isClaudeWindowId = (value: string): value is ClaudeWindowId => value in CLAUDE_WINDOWS;

const claudeWindow = (id: ClaudeWindowId, usedPercent: number, resetsAt: string | undefined) => {
  const spec = CLAUDE_WINDOWS[id];

  return makeLimitWindow({
    id,
    usedPercent,
    resetsAt,
    windowMinutes: spec.minutes,
    label: spec.label,
    models: "models" in spec ? spec.models : undefined,
  });
};

const RateLimitEvent = Schema.Struct({
  type: Schema.Literal("rate_limit_event"),
  rate_limit_info: Schema.Struct({
    status: Schema.optionalKey(Schema.String),
    rateLimitType: Schema.optionalKey(Schema.String),
    utilization: Schema.optionalKey(Schema.Number),
    resetsAt: Schema.optionalKey(Schema.Number),
  }),
});
const decodeRateLimitEvent = Schema.decodeUnknownOption(RateLimitEvent);

/** Stream-json utilization is a 0-1 fraction; a rejected request without one is at its limit. */
export const parseClaudeRateLimitEvent = (
  event: unknown,
): ReadonlyArray<UsageLimitWindow> | undefined => {
  const decoded = decodeRateLimitEvent(event);
  if (decoded._tag === "None") return undefined;

  const info = decoded.value.rate_limit_info;
  const type = info.rateLimitType;
  if (type === undefined || !isClaudeWindowId(type)) return undefined;

  const fraction = info.utilization ?? (info.status === "rejected" ? 1 : undefined);
  if (fraction === undefined) return undefined;

  return [claudeWindow(type, fraction * 100, isoFromEpochSeconds(info.resetsAt))];
};

const UsageBucket = Schema.NullOr(
  Schema.Struct({
    utilization: Schema.NullOr(Schema.Number),
    resets_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);
const UsageResponse = Schema.Struct({
  five_hour: Schema.optionalKey(UsageBucket),
  seven_day: Schema.optionalKey(UsageBucket),
  seven_day_opus: Schema.optionalKey(UsageBucket),
  seven_day_sonnet: Schema.optionalKey(UsageBucket),
});
const decodeUsageResponse = Schema.decodeUnknownOption(UsageResponse);

/** The OAuth usage endpoint reports utilization as 0-100. */
export const parseClaudeOauthUsage = (body: unknown): ReadonlyArray<UsageLimitWindow> => {
  const decoded = decodeUsageResponse(body);
  if (decoded._tag === "None") return [];

  const windows: UsageLimitWindow[] = [];
  for (const id of Object.keys(CLAUDE_WINDOWS)) {
    if (!isClaudeWindowId(id)) continue;
    const bucket = decoded.value[id];
    if (bucket === undefined || bucket === null || bucket.utilization === null) continue;
    windows.push(claudeWindow(id, bucket.utilization, isoFromString(bucket.resets_at)));
  }

  return windows;
};

const Credentials = Schema.fromJsonString(
  Schema.Struct({
    claudeAiOauth: Schema.optionalKey(
      Schema.Struct({
        accessToken: Schema.String,
        expiresAt: Schema.optionalKey(Schema.Number),
      }),
    ),
  }),
);
const decodeCredentials = Schema.decodeUnknownOption(Credentials);

const readOauthToken = async (homeDir: string, nowMs: number) => {
  const raw = await NodeFS.readFile(NodePath.join(homeDir, ".credentials.json"), "utf8").catch(
    () => undefined,
  );
  if (raw === undefined) return { kind: "missing" } as const;

  const decoded = decodeCredentials(raw);
  const oauth = decoded._tag === "Some" ? decoded.value.claudeAiOauth : undefined;
  if (oauth === undefined || oauth.accessToken.trim().length === 0)
    return { kind: "missing" } as const;
  if (oauth.expiresAt !== undefined && oauth.expiresAt <= nowMs)
    return { kind: "expired" } as const;

  return { kind: "token", token: oauth.accessToken.trim() } as const;
};

export const probeClaudeLimits: LimitProbe = async ({ homeDir, fetch, nowMs, signal }) => {
  if (homeDir === undefined) return unavailable("Claude Code's config folder could not be found.");

  const credential = await readOauthToken(homeDir, nowMs);
  if (credential.kind === "missing") {
    return unavailable("Sign in to Claude Code with a Claude plan to see its limits.");
  }
  if (credential.kind === "expired") {
    return unavailable("Claude's saved sign-in has expired. Run a Claude turn to renew it.");
  }

  const response = await fetch(CLAUDE_USAGE_URL, {
    headers: {
      authorization: `Bearer ${credential.token}`,
      "anthropic-beta": "oauth-2025-04-20",
      "user-agent": "claude-code/2.1.0",
    },
    redirect: "manual",
    signal,
  });
  if (!response.ok)
    return unavailable(`Claude did not return usage limits (HTTP ${response.status}).`);

  const windows = parseClaudeOauthUsage(await response.json());
  if (windows.length === 0) return unavailable("This Claude account reports no plan limits.");

  return { kind: "windows", source: "probe", windows };
};
