import type { PendingApproval } from "@scuttle/contracts";

export type RiskTier = "low" | "medium" | "high";

export const RISK_LABEL: Record<RiskTier, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

// Data loss, published state, privilege, or code run straight from the network.
const HIGH: ReadonlyArray<RegExp> = [
  /\brm\s+(?:\S+\s+)*-{1,2}(?:[a-z]*[rf]|recursive|force)/i,
  /\bfind\b.*\s-(?:delete|exec)\b/,
  /\bgit\s+push\b.*(?:--force|--mirror|--delete|\s-f\b|\s\+\S)/,
  /\bgit\s+(?:reset\s+--hard|clean\s+-\w*f|filter-(?:branch|repo)|branch\s+-D|stash\s+(?:drop|clear))/,
  /\b(?:sudo|doas|su)\b/,
  /\b(?:mkfs|dd|shred|truncate|fdisk|shutdown|reboot)\b/,
  /\bchmod\s+(?:-R\s+)?(?:777|a\+)|\bchown\s+-R/,
  /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|fi)?sh\b/,
  /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\b/i,
  /\b(?:npm|pnpm|yarn|bun|cargo|gem|twine|docker)\s+(?:publish|upload|push|yank)\b/,
  /\bgh\s+(?:release|repo\s+(?:delete|edit)|secret|pr\s+merge)\b/,
  /\b(?:terraform|tofu|pulumi)\s+(?:apply|destroy|up)\b|\bkubectl\s+(?:delete|apply|drain)\b/,
  /\b(?:vercel|netlify|fly|wrangler)\s+(?:deploy|--prod|publish)\b/,
  />\s*\/(?:dev|etc|usr|boot)\//,
  /(?:^|[\s/"'=])(?:\.env(?:\.\w+)?|id_(?:rsa|ed25519)|\.ssh\/|\.aws\/credentials)(?:$|[\s"'])/,
];

const READ_ONLY =
  /^(?:ls|cat|head|tail|less|wc|pwd|echo|which|whoami|date|file|stat|du|df|tree|rg|grep|ag|fd|find|sort|uniq|cut|diff|jq|true)\b/;
const GIT_READ_ONLY =
  /^git\s+(?:status|diff|log|show|blame|rev-parse|ls-files|branch(?:\s+(?:-a|-v|--list|--show-current).*)?$|remote\s+-v)/;
const CHECK_ONLY =
  /^(?:(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:test|check|lint|typecheck|fmt:check)\b|cargo\s+(?:test|check|clippy)\b|tsc\b.*--noEmit|pytest\b|go\s+(?:test|vet)\b)/;

const HARMLESS_REDIRECT = /\d?>&\d|(?:\d|&)?>{1,2}\s*\/dev\/null\b/g;
// Writes a file, or runs a second command from inside a read-only one.
const HIDES_WORK =
  />|<\(|\$\(|`|\btee\b|\s-(?:o|x|X|exec\w*|ok)\b|\s--(?:output|exec\w*|pre|ext-diff|textconv)\b/;

const isLowRisk = (part: string): boolean =>
  !HIDES_WORK.test(part) &&
  (READ_ONLY.test(part) || GIT_READ_ONLY.test(part) || CHECK_ONLY.test(part));

const splitCommand = (command: string): ReadonlyArray<string> =>
  command
    .split(/[;&|\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

/**
 * A reading aid, not a gate: it never approves anything. An unknown command is medium, and only a
 * line made entirely of known read-only steps is low.
 */
export const commandRisk = (command: string | null): RiskTier => {
  const text = command?.replaceAll(HARMLESS_REDIRECT, " ").trim() ?? "";
  if (text.length === 0) return "medium";
  if (HIGH.some((pattern) => pattern.test(text))) return "high";

  return splitCommand(text).every(isLowRisk) ? "low" : "medium";
};

/** A request without a command may still name one in its title, which can raise its tier but never lower it. */
export const approvalRisk = ({
  command,
  title,
}: Pick<PendingApproval, "command" | "title">): RiskTier => {
  if (command?.trim()) return commandRisk(command);
  return commandRisk(title) === "high" ? "high" : "medium";
};
