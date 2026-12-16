import { afterEach, describe, expect, it } from "bun:test";
import type { RuntimeMode, WorkerRuntimeMode } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { handleClaudeControlRequest } from "../../src/providers/claudePermissions.ts";
import type { HarnessEvent, HarnessTurnInput } from "../../src/providers/types.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

let crew: CrewHarness | undefined;
afterEach(async () => {
  await crew?.dispose();
  crew = undefined;
});

const setCaptainMode = (harness: CrewHarness, runtimeMode: RuntimeMode) =>
  harness.run(harness.threads.update(harness.agent.primaryThreadId, { runtimeMode }));

const delegateOverMcp = async (
  harness: CrewHarness,
  title: string,
  runtimeMode?: WorkerRuntimeMode,
) => {
  const result = await harness.mcp.delegateTask(harness.captain, {
    title,
    brief: title,
    runtime: "local",
    role: "small",
    ...(runtimeMode ? { runtimeMode } : {}),
  });
  await harness.started(title);
  const childThreadId = ThreadId.make(result.childThreadId);
  const detail = await harness.run(harness.threads.getDetail(childThreadId));
  const input = harness.inputs.find((i) => i.prompt.includes(`Task (task): ${title}`));
  return { childThreadId, threadMode: detail.thread.runtimeMode, turnMode: input?.runtimeMode };
};

const bashRequest = (input: HarnessTurnInput, command: string) => {
  const written: unknown[] = [];
  const done = handleClaudeControlRequest({
    parsed: {
      type: "control_request",
      request_id: "req-bash",
      request: { subtype: "can_use_tool", tool_name: "Bash", input: { command } },
    },
    input,
    writeStdin: (payload) => written.push(payload),
    pendingResolvers: new Set(),
  });
  return { written, done };
};

describe("delegated worker approvals", () => {
  it("inherits the Full default from a plain bot, takes an explicit Ask, and stays Auto otherwise", async () => {
    crew = await makeCrewHarness();
    const plain = await delegateOverMcp(crew, "Plain");
    expect(plain).toMatchObject({ threadMode: "full-access", turnMode: "full-access" });
    const explicit = await delegateOverMcp(crew, "Explicit", "approval-required");
    expect(explicit).toMatchObject({
      threadMode: "approval-required",
      turnMode: "approval-required",
    });

    await setCaptainMode(crew, "approval-required");
    const inherited = await delegateOverMcp(crew, "Inherited");
    expect(inherited).toMatchObject({
      threadMode: "approval-required",
      turnMode: "approval-required",
    });
    const loosened = await delegateOverMcp(crew, "Loosened", "auto");
    expect(loosened.threadMode).toBe("approval-required");
    for (const title of ["Plain", "Explicit", "Inherited", "Loosened"]) crew.finish(title);
  });

  it("lets a full-access parent's worker inherit full access and clamps explicit requests to the parent", async () => {
    crew = await makeCrewHarness();
    await setCaptainMode(crew, "full-access");
    const inherited = await delegateOverMcp(crew, "FullInherited");
    expect(inherited).toMatchObject({ threadMode: "full-access", turnMode: "full-access" });
    const explicit = await delegateOverMcp(crew, "FullExplicit", "auto-accept-edits");
    expect(explicit).toMatchObject({
      threadMode: "auto-accept-edits",
      turnMode: "auto-accept-edits",
    });

    await setCaptainMode(crew, "auto-accept-edits");
    const clamped = await delegateOverMcp(crew, "EditsClamped", "auto");
    expect(clamped.threadMode).toBe("auto-accept-edits");
    for (const title of ["FullInherited", "FullExplicit", "EditsClamped"]) crew.finish(title);
  });

  it("pauses an Ask worker's shell command until the parent view approves it", async () => {
    crew = await makeCrewHarness();
    await setCaptainMode(crew, "approval-required");
    const worker = await delegateOverMcp(crew, "Careful");
    const input = crew.inputs.find((i) => i.prompt.includes("Task (task): Careful"))!;

    const { written, done } = bashRequest(input, "git push --force");
    await until(
      async () =>
        (await crew!.run(crew!.agents.listCrewApprovals(crew!.agent.primaryThreadId))).length > 0,
    );
    const [pending] = await crew.run(crew.agents.listCrewApprovals(crew.agent.primaryThreadId));
    expect(pending).toMatchObject({
      childThreadId: worker.childThreadId,
      approval: { kind: "permission", command: "git push --force", status: "pending" },
    });
    expect(written).toEqual([]);

    await crew.run(
      crew.threads.respondApproval(worker.childThreadId, ApprovalId.make(pending!.approval.id), {
        optionId: "allow",
      }),
    );
    await done;
    expect(written).toEqual([
      {
        type: "control_response",
        response: {
          subtype: "success",
          request_id: "req-bash",
          response: { behavior: "allow", updatedInput: { command: "git push --force" } },
        },
      },
    ]);
    expect(await crew.run(crew.agents.listCrewApprovals(crew.agent.primaryThreadId))).toEqual([]);
    crew.finish("Careful");
  });

  it("keeps Ask and Plan on a steered turn", async () => {
    crew = await makeCrewHarness();
    await setCaptainMode(crew, "approval-required");
    const worker = await delegateOverMcp(crew, "Steered");
    await crew.run(crew.threads.update(worker.childThreadId, { interactionMode: "plan" }));

    await crew.run(
      crew.threads.steerRun(worker.childThreadId, { prompt: "Only plan it", origin: "user" }),
    );
    await until(() => crew!.inputs.some((i) => i.prompt.includes("Only plan it")));
    const steered = crew.inputs.find((i) => i.prompt.includes("Only plan it"))!;
    expect(steered.runtimeMode).toBe("approval-required");
    expect(steered.interactionMode).toBe("plan");

    const events: HarnessEvent[] = [];
    const { written, done } = bashRequest(
      { ...steered, emit: (event) => events.push(event) },
      "sleep 2",
    );
    await until(() => events.length > 0);
    expect(events[0]).toMatchObject({ kind: "approval.requested", approvalKind: "permission" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "deny" });
    await done;
    expect(written).toEqual([
      {
        type: "control_response",
        response: {
          subtype: "success",
          request_id: "req-bash",
          response: { behavior: "deny", message: "Denied by user." },
        },
      },
    ]);
  });
});

describe("plan mode", () => {
  it("asks before a shell command even when the thread runs tools on Auto", async () => {
    const events: HarnessEvent[] = [];
    const input: HarnessTurnInput = {
      config: {
        id: ProviderId.make("claude"),
        kind: "claude",
        name: "claude",
        enabled: true,
        binaryPath: "claude",
        launchArgs: "",
      },
      cwd: "/tmp",
      prompt: "Plan it",
      model: "default",
      runtimeMode: "auto",
      interactionMode: "plan",
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
    };
    const { written, done } = bashRequest(input, "git status");
    await until(() => events.length > 0);
    expect(events[0]).toMatchObject({ kind: "approval.requested", command: "git status" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "allow" });
    await done;
    expect(written).toHaveLength(1);
  });
});
