import { afterEach, describe, expect, it } from "bun:test";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import { handleClaudeControlRequest } from "../../src/providers/claudePermissions.ts";
import { DELEGATION_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

let crew: CrewHarness | undefined;
afterEach(async () => {
  await crew?.dispose();
  crew = undefined;
});

const delegate = async (harness: CrewHarness, title: string) => {
  const result = await harness.mcp.delegateTask(harness.captain, {
    title,
    brief: title,
    runtime: "local",
    role: "small",
  });
  await harness.started(title);

  return {
    delegationId: result.delegationId,
    childThreadId: ThreadId.make(result.childThreadId),
    input: harness.inputs.find((i) => i.prompt.includes(`Task (task): ${title}`))!,
  };
};

const answerBash = async (
  harness: CrewHarness,
  worker: Awaited<ReturnType<typeof delegate>>,
  command: string,
  optionId: "allow" | "deny",
) => {
  const done = handleClaudeControlRequest({
    parsed: {
      type: "control_request",
      request_id: `req-${command}`,
      request: { subtype: "can_use_tool", tool_name: "Bash", input: { command } },
    },
    input: worker.input,
    writeStdin: () => undefined,
    pendingResolvers: new Set(),
  });
  const pending = async () =>
    (await harness.run(harness.agents.listCrewApprovals(harness.agent.primaryThreadId))).find(
      (entry) => entry.approval.command === command,
    );
  await until(async () => (await pending()) !== undefined);
  const request = await pending();

  await harness.run(
    harness.threads.respondApproval(worker.childThreadId, ApprovalId.make(request!.approval.id), {
      optionId,
    }),
  );
  await done;
};

describe("worker approval report", () => {
  it("tells the bot how the user answered each prompt, and stays quiet for workers without one", async () => {
    crew = await makeCrewHarness();
    await crew.run(
      crew.threads.update(crew.agent.primaryThreadId, { runtimeMode: "approval-required" }),
    );
    const careful = await delegate(crew, "Careful");
    const quiet = await delegate(crew, "Quiet");

    await answerBash(crew, careful, "touch /tmp/x", "allow");
    await answerBash(crew, careful, "rm -rf /tmp/x", "deny");
    crew.finish("Careful");
    crew.finish("Quiet");
    await until(() => crew!.prompts.some((p) => p.includes(DELEGATION_WAKEUP_PROMPT)));

    const status = await crew.mcp.getTaskStatus(crew.captain, {
      delegationId: careful.delegationId,
    });
    expect(status.resolvedApprovals).toMatchObject([
      { command: "touch /tmp/x", outcome: "allowed", choice: "Allow" },
      { command: "rm -rf /tmp/x", outcome: "denied", choice: "Deny" },
    ]);
    expect(status.resolvedApprovals?.every((a) => a.resolvedAt !== undefined)).toBe(true);

    const quietStatus = await crew.mcp.getTaskStatus(crew.captain, {
      delegationId: quiet.delegationId,
    });
    expect(quietStatus).not.toHaveProperty("resolvedApprovals");

    const wakeup = crew.prompts.find((p) => p.includes(DELEGATION_WAKEUP_PROMPT))!;
    const deltaLines = wakeup.split("\n");
    const careLine = deltaLines.findIndex((line) => line.includes("Careful report"));
    const quietLine = deltaLines.findIndex((line) => line.includes("Quiet report"));
    expect(deltaLines[careLine + 1]).toMatch(
      /^ {2}The user answered this worker's permission prompts: allowed \(Approve shell command: touch \/tmp\/x\) at \S+; denied \(Approve shell command: rm -rf \/tmp\/x\) at \S+\.$/,
    );
    expect(deltaLines[quietLine + 1]).not.toContain("permission prompts");
    expect(wakeup.match(/permission prompts:/g)).toHaveLength(1);
  });
});
