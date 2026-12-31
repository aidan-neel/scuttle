import type { RuntimeMode } from "@scuttle/contracts";

export type ApprovalRequestKind = "read" | "edit" | "command" | "other";

export type ApprovalDisposition = "allow" | "ask";

/** Whether the provider applied the mode itself, or leaves every request to Scuttle. */
export type AutoJudge = "provider" | "scuttle";

interface RuntimePolicy {
  readonly claude: {
    readonly permissionMode: "default" | "acceptEdits" | "auto" | "bypassPermissions";
    readonly skipPermissionsFlag: boolean;
  };
  readonly codex: {
    readonly approvalPolicy: "untrusted" | "on-request" | "never";
    readonly sandbox: "read-only" | "workspace-write" | "danger-full-access";
  };
  readonly allows: ReadonlySet<ApprovalRequestKind>;
}

export const RUNTIME_POLICY: Record<RuntimeMode, RuntimePolicy> = {
  "approval-required": {
    claude: { permissionMode: "default", skipPermissionsFlag: false },
    codex: { approvalPolicy: "untrusted", sandbox: "read-only" },
    allows: new Set(["read"]),
  },
  "auto-accept-edits": {
    claude: { permissionMode: "acceptEdits", skipPermissionsFlag: false },
    codex: { approvalPolicy: "untrusted", sandbox: "workspace-write" },
    allows: new Set(["read", "edit"]),
  },
  auto: {
    claude: { permissionMode: "auto", skipPermissionsFlag: false },
    codex: { approvalPolicy: "on-request", sandbox: "workspace-write" },
    allows: new Set(["read"]),
  },
  "full-access": {
    claude: { permissionMode: "bypassPermissions", skipPermissionsFlag: true },
    codex: { approvalPolicy: "never", sandbox: "danger-full-access" },
    allows: new Set(["read", "edit", "command", "other"]),
  },
};

/**
 * Whether Scuttle answers an in-band request itself. A provider that already applied the mode
 * (Claude's permission mode, Codex's sandbox) only escalates what that mode refused, such as an
 * edit outside the workspace, so everything it sends asks unless the mode is Full. In auto mode an
 * ask goes to the approval policy first.
 */
export const approvalDisposition = (
  mode: RuntimeMode,
  kind: ApprovalRequestKind,
  autoJudge: AutoJudge,
): ApprovalDisposition => {
  if (mode === "full-access") return "allow";
  if (autoJudge === "provider") return "ask";
  return RUNTIME_POLICY[mode].allows.has(kind) ? "allow" : "ask";
};
