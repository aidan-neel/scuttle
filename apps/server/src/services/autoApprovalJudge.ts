import type { ApprovalOption } from "@scuttle/contracts";

export type AutoPermissionDecision =
  | { readonly kind: "allow"; readonly optionId: string; readonly reason: string }
  | { readonly kind: "escalate"; readonly reason: string };

export interface AutoPermissionInput {
  readonly title: string;
  readonly description?: string | undefined;
  readonly command?: string | undefined;
  readonly cwd: string;
  readonly options: ReadonlyArray<ApprovalOption>;
}

const DENY_OPTION = /^(?:deny|decline|reject|cancel|dismiss|no(?:\b|$))/i;
const ALLOW_OPTION = /^(?:allow|approve|accept|yes|proceed)\b/i;
const EXACT_ALLOW_IDS = ["allow", "allow_once", "approve", "yes", "accept"];
const EXACT_DENY_IDS = ["deny", "decline", "reject", "cancel", "reject_once"];

const optionText = (option: ApprovalOption): string => `${option.id} ${option.label}`.trim();

const isDenyOption = (option: ApprovalOption): boolean =>
  DENY_OPTION.test(option.id.trim()) ||
  DENY_OPTION.test(option.label.trim()) ||
  /\b(?:deny|decline|reject|cancel)\b/i.test(optionText(option));

export const findPermissionOption = (
  options: ReadonlyArray<ApprovalOption>,
  decision: "allow" | "deny",
): ApprovalOption | null => {
  if (options.length === 0) return null;

  if (decision === "allow") {
    for (const id of EXACT_ALLOW_IDS) {
      const exact = options.find(
        (option) => option.id.toLowerCase() === id && !isDenyOption(option),
      );
      if (exact) return exact;
    }
    const named = options.find(
      (option) =>
        !isDenyOption(option) &&
        (ALLOW_OPTION.test(option.id.trim()) || ALLOW_OPTION.test(option.label.trim())),
    );
    if (named) return named;
    return options.find((option) => !isDenyOption(option)) ?? null;
  }

  for (const id of EXACT_DENY_IDS) {
    const exact = options.find((option) => option.id.toLowerCase() === id);
    if (exact) return exact;
  }
  const named = options.find(
    (option) =>
      DENY_OPTION.test(option.id.trim()) ||
      DENY_OPTION.test(option.label.trim()) ||
      /\b(?:deny|decline|reject|cancel)\b/i.test(optionText(option)),
  );
  return named ?? null;
};

const FORCE_PUSH =
  /\bgit\s+push\b[^\n;&|]*(?:--force(?:-with-lease)?\b|--force-if-includes\b|(?:^|\s)-[a-zA-Z]*f[a-zA-Z]*(?=\s|$))/i;
const DELETE_WITHOUT_WHERE = (text: string): boolean =>
  text
    .split(";")
    .some((statement) => /\bdelete\s+from\b/i.test(statement) && !/\bwhere\b/i.test(statement));

const RISK_RULES: ReadonlyArray<readonly [string, (text: string) => boolean]> = [
  ["privilege escalation", (text) => /\b(?:sudo|doas)\b|\bsu\s+/i.test(text)],
  [
    "privilege escalation",
    (text) => /\bchmod\s+(?:-[a-zA-Z]+\s+)*0?777\b|\bchmod\b[^\n;&|]*\ba\+rwx\b/i.test(text),
  ],
  ["privilege escalation", (text) => /\bchown\b/i.test(text)],
  [
    "destructive filesystem wipe",
    (text) =>
      /\brm\s+(?:-[^\s]+\s+)*(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)\s+(?:--no-preserve-root\s+)?["']?(?:\/+|~|\$HOME|\$\{HOME\})["']?(?:\s|$|\/|\*)/i.test(
        text,
      ),
  ],
  ["destructive filesystem wipe", (text) => /\bmkfs(?:\.[a-z0-9]+)?\b/i.test(text)],
  [
    "destructive disk write",
    (text) => /\bdd\s+[^\n;&|]*\bif=/i.test(text) || /\bdd\b[^\n;&|]*\bof=\/dev\//i.test(text),
  ],
  ["system file modification", (text) => /(?:^|[\s'"=:])\/etc(?:\/|\b)/i.test(text)],
  [
    "credential directory access",
    (text) => /(?:^|[\s'"=:(])(?:~|\$HOME|\$\{HOME\})\/\.(?:ssh|aws|gnupg)\b/i.test(text),
  ],
  [
    "credential directory access",
    (text) => /(?:^|[\s'"=:@/])\.(?:ssh|aws|gnupg)(?:\/|\b)/i.test(text),
  ],
  [
    "secret exfiltration",
    (text) =>
      /(?:^|[\s'"=:@/])\.env(?!\.(?:example|sample|template)\b)(?:\.[a-z0-9_-]+)?(?=$|[\s'";|&:)])/i.test(
        text,
      ),
  ],
  ["destructive git push", (text) => FORCE_PUSH.test(text)],
  ["destructive git reset", (text) => /\bgit\s+reset\s+--hard\b/i.test(text)],
  ["destructive git clean", (text) => /\bgit\s+clean\b[^\n;&|]*-[a-zA-Z]*f/i.test(text)],
  ["external release", (text) => /\bgh\s+release\b/i.test(text)],
  [
    "package publish",
    (text) => /\b(?:npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b/i.test(text),
  ],
  ["cluster mutation", (text) => /\bkubectl\s+(?:delete|apply|drain|cordon)\b/i.test(text)],
  [
    "infrastructure mutation",
    (text) => /\bterraform\s+(?:apply|destroy|import|taint)\b/i.test(text),
  ],
  [
    "destructive SQL",
    (text) => /\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i.test(text),
  ],
  ["destructive SQL", (text) => DELETE_WITHOUT_WHERE(text)],
  [
    "remote script execution",
    (text) => /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i.test(text),
  ],
  [
    "external publish or deploy",
    (text) => /\b(?:docker|podman)\s+push\b|\b(?:fly|vercel|netlify)\s+deploy\b/i.test(text),
  ],
  [
    "system power control",
    (text) => /\b(?:shutdown|reboot|poweroff|halt)\b|\bkill\s+-9\s+1\b/i.test(text),
  ],
];

const escalationReason = (text: string): string | null => {
  for (const [label, matches] of RISK_RULES) {
    if (matches(text)) return `Escalated for ${label}.`;
  }
  return null;
};

const SAFE_ALLOW_REASON =
  "Allowed routine development permission in auto mode; no destructive or external action detected.";

export const classifyAutoPermission = (input: AutoPermissionInput): AutoPermissionDecision => {
  const riskText = [input.command ?? "", input.title, input.description ?? ""]
    .filter((part) => part.trim().length > 0)
    .join("\n");
  const risk = escalationReason(riskText);
  if (risk !== null) return { kind: "escalate", reason: risk };

  const allowOption = findPermissionOption(input.options, "allow");
  if (allowOption === null) {
    return { kind: "escalate", reason: "Escalated because the request has no clear allow option." };
  }

  return { kind: "allow", optionId: allowOption.id, reason: SAFE_ALLOW_REASON };
};
