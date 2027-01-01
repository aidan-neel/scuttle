import { describe, expect, it } from "bun:test";
import type { RuntimeMode } from "@scuttle/contracts";
import { buildClaudeArgs } from "../../src/providers/claudeAdapter.ts";
import { codexThreadPolicy } from "../../src/providers/codexApprovals.ts";
import {
  type ApprovalRequestKind,
  approvalDisposition,
  RUNTIME_POLICY,
} from "../../src/providers/runtimePolicy.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";

const KINDS: ReadonlyArray<ApprovalRequestKind> = ["read", "edit", "command", "other"];

const dispositions = (mode: RuntimeMode, judge: "provider" | "scuttle") =>
  Object.fromEntries(KINDS.map((kind) => [kind, approvalDisposition(mode, kind, judge)]));

describe("runtime policy table", () => {
  it("maps each mode to its Claude permission mode and skip flag", () => {
    const claude = Object.fromEntries(
      Object.entries(RUNTIME_POLICY).map(([mode, policy]) => [mode, policy.claude]),
    );
    expect(claude).toEqual({
      "approval-required": { permissionMode: "default", skipPermissionsFlag: false },
      "auto-accept-edits": { permissionMode: "acceptEdits", skipPermissionsFlag: false },
      auto: { permissionMode: "auto", skipPermissionsFlag: false },
      "full-access": { permissionMode: "bypassPermissions", skipPermissionsFlag: true },
    });
  });

  it("maps each mode to its Codex approval policy and sandbox", () => {
    expect(codexThreadPolicy("approval-required")).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "read-only",
    });
    expect(codexThreadPolicy("auto-accept-edits")).toEqual({
      approvalPolicy: "untrusted",
      sandbox: "workspace-write",
    });
    expect(codexThreadPolicy("auto")).toEqual({
      approvalPolicy: "on-request",
      sandbox: "workspace-write",
    });
    expect(codexThreadPolicy("full-access")).toEqual({
      approvalPolicy: "never",
      sandbox: "danger-full-access",
    });
  });

  it("allows only reads in approval-required and asks for everything else", () => {
    expect(dispositions("approval-required", "scuttle")).toEqual({
      read: "allow",
      edit: "ask",
      command: "ask",
      other: "ask",
    });
  });

  it("allows reads and edits but asks for commands in auto-accept-edits", () => {
    expect(dispositions("auto-accept-edits", "scuttle")).toEqual({
      read: "allow",
      edit: "allow",
      command: "ask",
      other: "ask",
    });
  });

  it.each(["approval-required", "auto-accept-edits", "auto"] as const)(
    "asks for everything a provider that already applied %s escalates",
    (mode) => {
      expect(Object.values(dispositions(mode, "provider"))).toEqual(Array(4).fill("ask"));
    },
  );

  it("sends everything but reads to the approval policy in auto when Scuttle is the only judge", () => {
    expect(dispositions("auto", "scuttle")).toEqual({
      read: "allow",
      edit: "ask",
      command: "ask",
      other: "ask",
    });
  });

  it("allows every kind in full-access whoever judges", () => {
    expect(Object.values(dispositions("full-access", "provider"))).toEqual(Array(4).fill("allow"));
    expect(Object.values(dispositions("full-access", "scuttle"))).toEqual(Array(4).fill("allow"));
  });
});

describe("Claude CLI arguments", () => {
  const argsFor = (mode: RuntimeMode, interactionMode: "default" | "plan" = "default") =>
    buildClaudeArgs(makeHarnessInput(mode, { interactionMode }).input);
  const permissionModeOf = (args: string[]) => args[args.indexOf("--permission-mode") + 1];

  it.each([
    ["approval-required", "default"],
    ["auto-accept-edits", "acceptEdits"],
    ["auto", "auto"],
    ["full-access", "bypassPermissions"],
  ] as const)("passes --permission-mode for %s", (mode, expected) => {
    expect(permissionModeOf(argsFor(mode))).toBe(expected);
  });

  it("passes the dangerous skip flag only in full-access", () => {
    expect(argsFor("full-access")).toContain("--allow-dangerously-skip-permissions");
    for (const mode of ["approval-required", "auto-accept-edits", "auto"] as const) {
      expect(argsFor(mode)).not.toContain("--allow-dangerously-skip-permissions");
    }
  });

  it("uses plan permission mode in plan interaction regardless of runtime mode", () => {
    expect(permissionModeOf(argsFor("full-access", "plan"))).toBe("plan");
  });
});
