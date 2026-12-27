import type { ProviderKind } from "@scuttle/contracts";
import { isObject } from "./guards.ts";
import { JsonRpcResponseError } from "./stdioJsonRpc.ts";

/** The account has used up a plan, credit, or spend limit, so the same request keeps failing. */
export class ProviderQuotaError extends Error {
  override readonly name = "ProviderQuotaError";
}

// From `codex app-server generate-ts`. `rateLimitExceeded` is a short limit, so it is left out.
const CODEX_QUOTA_ERRORS: ReadonlySet<unknown> = new Set([
  "usageLimitExceeded",
  "apiKeySpendLimitExceeded",
  "projectSpendLimitExceeded",
  "organizationSpendLimitExceeded",
  "gatewaySpendLimitExceeded",
]);

export const codexTurnError = (error: unknown): Error => {
  const details = isObject(error) ? error : {};
  const message = typeof details.message === "string" ? details.message : "Codex turn failed.";
  return CODEX_QUOTA_ERRORS.has(details.codexErrorInfo)
    ? new ProviderQuotaError(message)
    : new Error(message);
};

// Anchored, because Claude's short rate limit says it is "not your usage limit".
const CLAUDE_QUOTA_TEXT =
  /^(?:you['’]ve hit your (?:\w+ ){0,2}limit|you['’]re out of (?:extra usage|usage credits)|claude (?:ai )?usage limit reached)/i;

export const isClaudeLimitRejection = (event: Record<string, unknown>): boolean =>
  isObject(event.rate_limit_info) && event.rate_limit_info.status === "rejected";

export const claudeResultError = (message: string, limitRejected: boolean): Error =>
  limitRejected || CLAUDE_QUOTA_TEXT.test(message)
    ? new ProviderQuotaError(message)
    : new Error(message);

const OPENCODE_QUOTA_TEXT =
  /\b(?:OpenCode Go|Free|Workspace|ChatGPT)(?: [\w-]+)? usage limit reached|\breached the spend limit for this model|\b(?:GoUsageLimitError|FreeUsageLimitError|BudgetLimitError|insufficient_quota)\b/i;

/** Other ACP agents have no quota error Scuttle knows the shape of, so theirs pass through. */
export const acpTurnError = (kind: ProviderKind, error: unknown): unknown =>
  kind === "opencode" &&
  error instanceof JsonRpcResponseError &&
  OPENCODE_QUOTA_TEXT.test(error.message)
    ? new ProviderQuotaError(error.message, { cause: error })
    : error;
