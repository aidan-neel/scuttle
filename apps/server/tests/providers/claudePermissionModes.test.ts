import { describe, expect, it } from "bun:test";
import type { RuntimeMode } from "@scuttle/contracts";
import { handleClaudeControlRequest } from "../../src/providers/claudePermissions.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";

const request = async (input: HarnessTurnInput, toolName: string, toolInput: object) => {
  const written: unknown[] = [];
  const done = handleClaudeControlRequest({
    parsed: {
      request_id: "r1",
      request: { subtype: "can_use_tool", tool_name: toolName, input: toolInput },
    },
    input,
    writeStdin: (payload) => written.push(payload),
    pendingResolvers: new Set(),
  });
  return { written, done };
};

const behaviorOf = (written: unknown[]) =>
  (written[0] as { response: { response: { behavior: string } } }).response.response.behavior;

describe("Claude can_use_tool by runtime mode", () => {
  it("allows a Bash command without asking in full-access", async () => {
    const { input, events } = makeHarnessInput("full-access");
    const { written, done } = await request(input, "Bash", { command: "rm -rf build" });
    await done;
    expect(events).toEqual([]);
    expect(behaviorOf(written)).toBe("allow");
  });

  it.each(["approval-required", "auto-accept-edits", "auto"] as const satisfies RuntimeMode[])(
    "asks before a Bash command in %s",
    async (mode) => {
      const { input, events } = makeHarnessInput(mode);
      const { written, done } = await request(input, "Bash", { command: "rm -rf build" });
      await Promise.resolve();
      expect(events[0]).toMatchObject({ kind: "approval.requested", command: "rm -rf build" });
      expect(written).toEqual([]);
      if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "deny" });
      await done;
      expect(behaviorOf(written)).toBe("deny");
    },
  );

  it("asks for an edit the CLI escalates in auto-accept-edits, such as one outside the workspace", async () => {
    const { input, events } = makeHarnessInput("auto-accept-edits");
    const { done } = await request(input, "Edit", { file_path: "/etc/hosts" });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "allow" });
    await done;
  });

  it("asks for an edit tool request in approval-required", async () => {
    const { input, events } = makeHarnessInput("approval-required");
    const { done } = await request(input, "Write", { file_path: "/tmp/a" });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "allow" });
    await done;
  });

  it("still asks a question in full-access", async () => {
    const { input, events } = makeHarnessInput("full-access");
    const { done } = await request(input, "AskUserQuestion", {
      questions: [{ question: "Which?", options: [] }],
    });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested", approvalKind: "question" });
    if (events[0]?.kind === "approval.requested")
      events[0].resolve({ optionId: "x", dismissed: true });
    await done;
  });

  it.each([
    ["mcp__scuttle__scuttle_ask_user", {}],
    ["mcp__scuttle__scuttle_ask_parent", {}],
    ["mcp__scuttle__scuttle_tool_call", { name: "scuttle_ask_user" }],
  ])("runs the question tool %s %j without an approval in plan mode", async (tool, toolInput) => {
    const { input, events } = makeHarnessInput("approval-required", { interactionMode: "plan" });
    const { written, done } = await request(input, tool, toolInput);
    await done;
    expect(events).toEqual([]);
    expect(behaviorOf(written)).toBe("allow");
  });

  it("still asks before another Scuttle tool in plan mode", async () => {
    const { input, events } = makeHarnessInput("full-access", { interactionMode: "plan" });
    const { done } = await request(input, "mcp__scuttle__scuttle_tool_call", {
      name: "scuttle_memory_save",
    });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "deny" });
    await done;
  });

  it("asks before a Bash command in full-access while plan interaction is on", async () => {
    const { input, events } = makeHarnessInput("full-access", { interactionMode: "plan" });
    const { done } = await request(input, "Bash", { command: "ls" });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "allow" });
    await done;
  });
});
