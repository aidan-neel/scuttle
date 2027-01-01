import { describe, expect, it } from "bun:test";
import type { InteractionMode, ProviderConfig, RuntimeMode } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { handleClaudeControlRequest } from "../../src/providers/claudePermissions.ts";
import { describeScuttleToolApproval } from "../../src/providers/scuttleToolApproval.ts";
import type { HarnessEvent, HarnessTurnInput } from "../../src/providers/types.ts";

const config: ProviderConfig = {
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude",
  enabled: true,
  binaryPath: "claude",
  launchArgs: "",
};

const requestTool = (
  toolName: string,
  toolInput: Record<string, unknown>,
  modes: { readonly runtimeMode: RuntimeMode; readonly interactionMode: InteractionMode },
) => {
  const written: unknown[] = [];
  const emitted: HarnessEvent[] = [];
  const input: HarnessTurnInput = {
    config,
    cwd: "/tmp",
    prompt: "coordinate the crew",
    model: "claude-opus-5-5",
    ...modes,
    signal: new AbortController().signal,
    emit: (event) => emitted.push(event),
  };
  void handleClaudeControlRequest({
    parsed: {
      type: "control_request",
      request_id: `req-${toolName}`,
      request: { subtype: "can_use_tool", tool_name: toolName, input: toolInput },
    },
    input,
    writeStdin: (payload) => written.push(payload),
    pendingResolvers: new Set(),
  });
  return { written, emitted };
};

const ask = { runtimeMode: "approval-required", interactionMode: "default" } as const;
const plan = { runtimeMode: "approval-required", interactionMode: "plan" } as const;

const delegateInput = {
  title: "Fix login redirect",
  brief: "\n  Stop the redirect loop after sign-in.\nThen add a regression test.",
  role: "small",
  runtime: "worktree",
  branch: "main",
  headBranch: "fix/login-redirect",
};

describe("Ask mode Scuttle tool approvals", () => {
  it("auto-allows Scuttle's coordination and read-only tools without a prompt", () => {
    for (const tool of [
      "mcp__scuttle__scuttle_task_status",
      "mcp__scuttle__scuttle_task_steer",
      "mcp__scuttle__scuttle_memory_save",
      "mcp__scuttle__scuttle_scratchpad_write",
      "mcp__scuttle__scuttle_delegate_task",
    ]) {
      const { written, emitted } = requestTool(tool, delegateInput, ask);
      expect(emitted).toEqual([]);
      expect(written).toMatchObject([
        { response: { subtype: "success", response: { behavior: "allow" } } },
      ]);
    }
  });

  it("still gates file, shell, side-effecting Scuttle, and look-alike tools", () => {
    for (const tool of [
      "Bash",
      "Edit",
      "Write",
      "mcp__scuttle__scuttle_worktree_handoff",
      "mcp__scuttle__scuttle_schedule_task",
      "mcp__scuttle__scuttle_preview_evaluate",
      "mcp__scuttle__scuttle_unknown_tool",
      "mcp__other__scuttle_task_status",
    ]) {
      const { written, emitted } = requestTool(tool, { command: "rm -rf build" }, ask);
      expect(written).toEqual([]);
      expect(emitted).toMatchObject([{ kind: "approval.requested", approvalKind: "permission" }]);
    }
  });

  it("keeps gating Scuttle tools in Plan mode", () => {
    const { written, emitted } = requestTool("mcp__scuttle__scuttle_task_status", {}, plan);
    expect(written).toEqual([]);
    expect(emitted).toMatchObject([{ title: "Approve Scuttle: Check Delegated Task Status" }]);
  });
});

describe("Scuttle tool approval cards", () => {
  it("shows a delegation's title, role, branches, and first brief line", () => {
    const { emitted } = requestTool("mcp__scuttle__scuttle_delegate_task", delegateInput, plan);
    const approval = emitted[0];
    if (approval?.kind !== "approval.requested") throw new Error("expected an approval");

    expect(approval.title).toBe("Delegate worker: Fix login redirect");
    expect(approval.description).toBe(
      "Role: small · new worktree from main · Branch: fix/login-redirect\n" +
        "Brief: Stop the redirect loop after sign-in.",
    );
    expect(`${approval.title} ${approval.description}`).not.toContain("mcp__");
  });

  it("stays readable when a delegation's input is incomplete", () => {
    expect(describeScuttleToolApproval("mcp__scuttle__scuttle_delegate_task", {})).toEqual({
      title: "Delegate worker: untitled task",
      description: "Role: same model as this thread · new worktree",
    });
  });

  it("names other Scuttle tools by their title and shows their arguments", () => {
    expect(
      describeScuttleToolApproval("mcp__scuttle__scuttle_pr_ci_rerun", { prNumber: 12 }),
    ).toEqual({
      title: "Approve Scuttle: Rerun Failed PR CI Checks",
      description: "PR number: 12",
    });
    expect(describeScuttleToolApproval("Bash", { command: "ls" })).toBeUndefined();
  });

  it("lists the schedule arguments, including a nested model selection and false flags", () => {
    const { emitted } = requestTool(
      "mcp__scuttle__scuttle_schedule_task",
      {
        name: "Check inbox",
        prompt: "Read new messages",
        cronExpression: "@daily",
        enabled: false,
        modelSelection: { providerKind: "claude", model: "sonnet" },
      },
      ask,
    );

    expect(emitted).toMatchObject([
      {
        title: "Approve Scuttle: Create Scheduled Task",
        description:
          "Name: Check inbox\nPrompt: Read new messages\nCron expression: @daily\nEnabled: false\nModel selection: Provider kind: claude, Model: sonnet",
      },
    ]);
  });

  it("asks to approve the plan by name and includes its Markdown", () => {
    const { emitted } = requestTool("ExitPlanMode", { plan: "## Search\n\nRun `bun test`." }, plan);

    expect(emitted).toMatchObject([
      {
        title: "Approve plan",
        description: "## Search\n\nRun `bun test`.",
      },
    ]);
  });

  it("runs a plan as the reader rewrote it", async () => {
    const answered = async (customText?: string) => {
      const { emitted, written } = requestTool("ExitPlanMode", { plan: "Port a.ts" }, plan);
      const [request] = emitted;
      if (request?.kind !== "approval.requested") throw new Error("No approval was requested.");
      request.resolve({ optionId: "allow", customText });
      await Bun.sleep(0);
      return written[0];
    };

    expect(await answered("Port b.ts")).toMatchObject({
      response: { response: { behavior: "allow", updatedInput: { plan: "Port b.ts" } } },
    });
    expect(await answered()).toMatchObject({
      response: { response: { behavior: "allow", updatedInput: { plan: "Port a.ts" } } },
    });
  });
});
