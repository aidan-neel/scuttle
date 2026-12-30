import { asString, isObject } from "./guards.ts";
import { claudeResultError } from "./quotaError.ts";

/** Claude Code no longer has the session this turn asked to resume. */
export class ClaudeSessionLostError extends Error {
  override readonly name = "ClaudeSessionLostError";
}

const SESSION_NOT_FOUND = /no conversation found with session id/i;

const SUBTYPE_MESSAGES: Readonly<Record<string, string>> = {
  error_max_turns: "Claude Code reached its turn limit before finishing.",
  error_max_budget_usd: "Claude Code reached its spending limit before finishing.",
};

const errorText = (entry: unknown): string | undefined => {
  const text = isObject(entry) ? asString(entry.message) : asString(entry);
  return text?.trim() || undefined;
};

// Failures before or during a turn carry their detail in `errors`; only API failures use `result`.
export const claudeFailure = (
  result: Record<string, unknown>,
  context: { readonly stderr: string; readonly limitRejected: boolean },
): Error => {
  const listed = Array.isArray(result.errors) ? result.errors.map(errorText) : [];
  const detail = errorText(result.result) ?? [...new Set(listed.filter(Boolean))].join("\n");
  if (
    result.startup_failure_reason === "resume_target_not_found" ||
    SESSION_NOT_FOUND.test(detail)
  ) {
    return new ClaudeSessionLostError(detail || "Claude Code could not find this conversation.");
  }
  return claudeResultError(
    detail ||
      SUBTYPE_MESSAGES[asString(result.subtype) ?? ""] ||
      context.stderr.trim() ||
      "Claude Code stopped without saying why.",
    context.limitRejected,
  );
};
