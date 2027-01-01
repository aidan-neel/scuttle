import { omitUndefined } from "@scuttle/shared/object";
import type { RuntimeMode } from "@scuttle/contracts";
import { asString, isObject } from "./guards.ts";
import { type ApprovalRequestKind, approvalDisposition, RUNTIME_POLICY } from "./runtimePolicy.ts";
import type { ApprovalDecision, HarnessTurnInput } from "./types.ts";

export const codexThreadPolicy = (mode: RuntimeMode) => RUNTIME_POLICY[mode].codex;

interface CodexApprovalSpec {
  readonly kind: ApprovalRequestKind;
  readonly title: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly grant: (params: Record<string, unknown>) => unknown;
  readonly decline: unknown;
  readonly toResponse: (decision: ApprovalDecision, params: Record<string, unknown>) => unknown;
}

const DECISION_OPTIONS = [
  { id: "accept", label: "Approve once" },
  { id: "acceptForSession", label: "Approve for session" },
  { id: "decline", label: "Decline" },
];

const decisionSpec = (kind: ApprovalRequestKind, title: string): CodexApprovalSpec => ({
  kind,
  title,
  options: DECISION_OPTIONS,
  grant: () => ({ decision: "accept" }),
  decline: { decision: "decline" },
  toResponse: (decision) => ({ decision: decision.optionId }),
});

const permissionsSpec: CodexApprovalSpec = {
  kind: "other",
  title: "Approve additional permissions",
  options: DECISION_OPTIONS,
  grant: (params) => ({ permissions: isObject(params.permissions) ? params.permissions : {} }),
  decline: { permissions: {} },
  toResponse: (decision, params) => {
    if (decision.optionId === "decline") return { permissions: {} };
    return {
      permissions: isObject(params.permissions) ? params.permissions : {},
      scope: decision.optionId === "acceptForSession" ? "session" : "turn",
    };
  },
};

const elicitationSpec: CodexApprovalSpec = {
  kind: "other",
  title: "Approve tool call",
  options: [
    { id: "accept", label: "Approve" },
    { id: "decline", label: "Decline" },
  ],
  grant: () => ({ action: "accept", content: null }),
  decline: { action: "decline", content: null },
  toResponse: (decision) => ({
    action: decision.optionId === "accept" ? "accept" : "decline",
    content: null,
  }),
};

const APPROVAL_SPECS: Record<string, CodexApprovalSpec> = {
  "item/commandExecution/requestApproval": decisionSpec("command", "Approve command execution"),
  "item/fileChange/requestApproval": decisionSpec("edit", "Approve file changes"),
  "item/permissions/requestApproval": permissionsSpec,
};

const isApprovalElicitation = (params: Record<string, unknown>) =>
  isObject(params._meta) && asString(params._meta.codex_approval_kind) !== undefined;

const askCodexUser = (
  input: HarnessTurnInput,
  requestId: string,
  spec: CodexApprovalSpec,
  params: Record<string, unknown>,
) => {
  const reason = asString(params.reason) ?? asString(params.message);
  const command = asString(params.command) ?? reason;
  const server = asString(params.serverName);
  const tool = server ? `mcp:${server}` : undefined;
  return new Promise<ApprovalDecision>((resolve) => {
    if (input.signal.aborted) {
      resolve({ optionId: "decline", dismissed: true });
      return;
    }
    input.emit({
      kind: "approval.requested",
      requestId,
      approvalKind: "permission",
      title: spec.title,
      ...omitUndefined({ description: reason, command }),
      requestKind: spec.kind,
      ...(tool ? { tool } : {}),
      options: spec.options,
      resolve,
    });
  });
};

/** Answers every approval-style server request; anything else Codex asks gets `{}`. */
export const answerCodexServerRequest = async (
  input: HarnessTurnInput,
  requestId: string,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> => {
  if (method === "mcpServer/elicitation/request" && !isApprovalElicitation(params)) {
    return elicitationSpec.decline;
  }
  const spec =
    method === "mcpServer/elicitation/request" ? elicitationSpec : APPROVAL_SPECS[method];
  if (!spec) return {};
  if (approvalDisposition(input.runtimeMode, spec.kind, "provider") === "allow") {
    return spec.grant(params);
  }
  const decision = await askCodexUser(input, requestId, spec, params);
  if (decision.dismissed) return spec.decline;
  return spec.toResponse(decision, params);
};
