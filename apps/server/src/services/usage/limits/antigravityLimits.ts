import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import type { UsageLimitWindow } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  isoFromString,
  type LimitProbe,
  type LimitProbeContext,
  makeLimitWindow,
  SESSION_MINUTES,
  unavailable,
  WEEK_MINUTES,
} from "./limitWindows.ts";

const DAILY_ENDPOINT = "https://daily-cloudcode-pa.googleapis.com";
const PROD_ENDPOINT = "https://cloudcode-pa.googleapis.com";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const EXPIRY_MARGIN_MS = 60_000;

const BUCKET_WINDOWS = new Map([
  ["5h", { minutes: SESSION_MINUTES, label: "5h" }],
  ["weekly", { minutes: WEEK_MINUTES, label: "7d" }],
]);

const Bucket = Schema.Struct({
  bucketId: Schema.String,
  remainingFraction: Schema.optionalKey(Schema.Number),
  resetTime: Schema.optionalKey(Schema.String),
  window: Schema.optionalKey(Schema.String),
  displayName: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
const QuotaSummary = Schema.Struct({
  groups: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        displayName: Schema.optionalKey(Schema.String),
        buckets: Schema.optionalKey(Schema.Array(Bucket)),
      }),
    ),
  ),
  buckets: Schema.optionalKey(Schema.Array(Bucket)),
});
const decodeQuotaSummary = Schema.decodeUnknownOption(QuotaSummary);

interface BucketFamily {
  readonly name: string;
  readonly models?: ReadonlyArray<string>;
}

const bucketFamily = (bucketId: string, groupName: string | undefined): BucketFamily => {
  if (bucketId.startsWith("3p-")) return { name: "Claude & GPT", models: ["claude", "gpt"] };
  if (bucketId.startsWith("gemini-argon-") || bucketId.startsWith("gemini-carbon-")) {
    return { name: groupName?.trim() || "Gemini", models: ["gemini"] };
  }
  if (bucketId.startsWith("gemini-")) return { name: "Gemini", models: ["gemini"] };

  return { name: groupName?.trim() || bucketId };
};

export const parseAntigravityQuotaSummary = (body: unknown): ReadonlyArray<UsageLimitWindow> => {
  const decoded = decodeQuotaSummary(body);
  if (decoded._tag === "None") return [];

  const summary = decoded.value;
  const groups = summary.groups?.some((group) => (group.buckets?.length ?? 0) > 0)
    ? summary.groups
    : [{ displayName: undefined, buckets: summary.buckets }];
  const windows = new Map<string, UsageLimitWindow>();
  for (const group of groups ?? []) {
    for (const bucket of group.buckets ?? []) {
      if (bucket.disabled === true || bucket.remainingFraction === undefined) continue;
      const known = BUCKET_WINDOWS.get(bucket.window ?? "");
      const family = bucketFamily(bucket.bucketId, group.displayName);
      const remaining = Math.min(1, Math.max(0, bucket.remainingFraction));
      windows.set(
        bucket.bucketId,
        makeLimitWindow({
          id: bucket.bucketId,
          usedPercent: (1 - remaining) * 100,
          windowMinutes: known?.minutes,
          label: `${known?.label ?? bucket.displayName?.trim() ?? "Quota"} · ${family.name}`,
          kind: known === undefined ? "other" : undefined,
          resetsAt: isoFromString(bucket.resetTime),
          models: family.models,
        }),
      );
    }
  }

  return [...windows.values()];
};

const AcpTokenFile = Schema.fromJsonString(
  Schema.Struct({
    client_id: Schema.NonEmptyString,
    client_secret: Schema.NonEmptyString,
    refresh_token: Schema.NonEmptyString,
    project_id: Schema.optionalKey(Schema.String),
  }),
);
const CliTokenFile = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.Struct({
      access_token: Schema.NonEmptyString,
      expiry: Schema.optionalKey(Schema.String),
    }),
  }),
);
const TokenResponse = Schema.Struct({ access_token: Schema.NonEmptyString });
const decodeAcpToken = Schema.decodeUnknownOption(AcpTokenFile);
const decodeCliToken = Schema.decodeUnknownOption(CliTokenFile);
const decodeTokenResponse = Schema.decodeUnknownOption(TokenResponse);

type AccessToken =
  | { readonly kind: "token"; readonly accessToken: string; readonly projectId?: string }
  | { readonly kind: "missing" | "expired" | "refreshFailed" };

const readText = (file: string) => NodeFS.readFile(file, "utf8").catch(() => undefined);

const refreshAcpToken = async (
  raw: string,
  { fetch, signal }: LimitProbeContext,
): Promise<AccessToken> => {
  const decoded = decodeAcpToken(raw);
  if (decoded._tag === "None") return { kind: "missing" };

  const token = decoded.value;
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    body: new URLSearchParams({
      client_id: token.client_id,
      client_secret: token.client_secret,
      refresh_token: token.refresh_token,
      grant_type: "refresh_token",
    }),
    redirect: "manual",
    signal,
  });
  const refreshed = response.ok ? decodeTokenResponse(await response.json()) : undefined;
  if (refreshed === undefined || refreshed._tag === "None") return { kind: "refreshFailed" };

  return {
    kind: "token",
    accessToken: refreshed.value.access_token,
    ...(token.project_id ? { projectId: token.project_id } : {}),
  };
};

const readAccessToken = async (
  acpDir: string,
  context: LimitProbeContext,
): Promise<AccessToken> => {
  const acpToken = await readText(NodePath.join(acpDir, "acp_token.json"));
  if (acpToken !== undefined) return refreshAcpToken(acpToken, context);

  const cliToken = await readText(NodePath.join(acpDir, "antigravity-oauth-token"));
  const decoded = cliToken === undefined ? undefined : decodeCliToken(cliToken);
  if (decoded === undefined || decoded._tag === "None") return { kind: "missing" };

  const expiresMs = Date.parse(decoded.value.token.expiry ?? "");
  if (!(expiresMs > context.nowMs + EXPIRY_MARGIN_MS)) return { kind: "expired" };

  return { kind: "token", accessToken: decoded.value.token.access_token };
};

const TOKEN_MESSAGES = {
  missing: "Sign in to Antigravity with Google to see its limits.",
  expired: "Antigravity's saved sign-in has expired. Run an Antigravity turn to renew it.",
  refreshFailed: "Antigravity's sign-in could not be refreshed. Sign in again to see its limits.",
} as const;

export const probeAntigravityLimits: LimitProbe = async (context) => {
  const { config, homeDir, fetch, signal } = context;
  const authMethod = config.authMethod ?? "oauth-personal";
  if (authMethod !== "oauth-personal" && authMethod !== "oauth-business") {
    return unavailable("Plan limits are only reported for Google sign-in accounts.");
  }
  if (homeDir === undefined) return unavailable("Antigravity's profile folder could not be found.");

  const acpToken = await readAccessToken(NodePath.join(homeDir, "antigravity-acp"), context);
  const token =
    acpToken.kind === "missing"
      ? await readAccessToken(NodePath.join(homeDir, "antigravity-cli"), context)
      : acpToken;
  if (token.kind !== "token") return unavailable(TOKEN_MESSAGES[token.kind]);

  const endpoints =
    authMethod === "oauth-business"
      ? [PROD_ENDPOINT, DAILY_ENDPOINT]
      : [DAILY_ENDPOINT, PROD_ENDPOINT];
  for (const endpoint of endpoints) {
    const response = await fetch(`${endpoint}/v1internal:retrieveUserQuotaSummary`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(token.projectId ? { project: token.projectId } : {}),
      redirect: "manual",
      signal,
    }).catch(() => undefined);
    if (response === undefined || !response.ok) continue;
    const windows = parseAntigravityQuotaSummary(await response.json().catch(() => undefined));
    if (windows.length > 0) return { kind: "windows", source: "probe", windows };
  }

  return unavailable("Antigravity did not return usable quota information.");
};
