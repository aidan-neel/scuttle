import type { ApprovalOption, PolicyDecision, PolicyRule } from "@scuttle/contracts";
import type { ApprovalRequestKind } from "../providers/runtimePolicy.ts";
import { decidePermission, type PolicyRequest } from "./governance/approvalPolicy.ts";
import { toolName } from "./governance/toolPolicy.ts";

export type AutoPermissionDecision =
  | { readonly kind: "resolve"; readonly optionId: string; readonly policy: PolicyDecision }
  | { readonly kind: "ask"; readonly policy: PolicyDecision };

export interface AutoPermissionInput {
  readonly title: string;
  readonly description?: string | undefined;
  readonly command?: string | undefined;
  readonly requestKind?: ApprovalRequestKind | undefined;
  readonly tool?: string | undefined;
  readonly paths?: ReadonlyArray<string> | undefined;
  readonly cwd: string;
  readonly branch?: string | null | undefined;
  readonly options: ReadonlyArray<ApprovalOption>;
  readonly rules?: ReadonlyArray<PolicyRule> | undefined;
}

const DENY_OPTION = /^(?:deny|decline|reject|cancel|dismiss|no(?:\b|$))/i;
const ALLOW_OPTION = /^(?:allow|approve|accept|yes|proceed)\b/i;
const EXACT_ALLOW_IDS = ["allow", "allow_once", "once", "approve", "yes", "accept"];
const LASTING_OPTION = /\b(?:always|session|forever|permanent(?:ly)?)\b|_always|ForSession/i;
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
    const allowing = options.filter((option) => !isDenyOption(option));
    const named = allowing.filter(
      (option) => ALLOW_OPTION.test(option.id.trim()) || ALLOW_OPTION.test(option.label.trim()),
    );
    const once = (option: ApprovalOption) => !LASTING_OPTION.test(optionText(option));
    return named.find(once) ?? named[0] ?? allowing.find(once) ?? allowing[0] ?? null;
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

const toPolicyRequest = (input: AutoPermissionInput): PolicyRequest => {
  const { command, requestKind = command ? "command" : "other" } = input;
  if (requestKind === "command")
    return { kind: "command", command: command ?? input.description ?? "" };
  return {
    kind: "tool",
    request: {
      kind: requestKind,
      tool: input.tool ?? toolName(input.title),
      detail: [input.title, input.description, command].filter(Boolean).join("\n"),
      paths: input.paths ?? [],
    },
  };
};

export const classifyAutoPermission = (input: AutoPermissionInput): AutoPermissionDecision => {
  const policy = decidePermission({
    request: toPolicyRequest(input),
    cwd: input.cwd,
    branch: input.branch,
    rules: input.rules,
  });
  if (policy.verdict === "ask") return { kind: "ask", policy };

  const option = findPermissionOption(input.options, policy.verdict);
  if (option) return { kind: "resolve", optionId: option.id, policy };
  return {
    kind: "ask",
    policy: {
      ...policy,
      verdict: "ask",
      reason: `${policy.reason} The prompt has no ${policy.verdict} option.`,
    },
  };
};
