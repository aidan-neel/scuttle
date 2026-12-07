import { describe, expect, it } from "bun:test";
import type { RuntimeMode } from "@scuttle/contracts";
import { answerCodexServerRequest } from "../../src/providers/codexApprovals.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";

const METHODS = [
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
  "item/permissions/requestApproval",
] as const;

const PERMISSIONS = { network: { enabled: true }, fileSystem: null };

describe("Codex approval requests under full-access", () => {
  it.each(METHODS)("accepts %s without emitting an approval", async (method) => {
    const { input, events } = makeHarnessInput("full-access");
    const answer = await answerCodexServerRequest(input, "1", method, {
      permissions: PERMISSIONS,
    });
    expect(events).toEqual([]);
    expect(answer).toEqual(
      method === "item/permissions/requestApproval"
        ? { permissions: PERMISSIONS }
        : { decision: "accept" },
    );
  });

  it("accepts an approval-kind MCP elicitation without emitting", async () => {
    const { input, events } = makeHarnessInput("full-access");
    const answer = await answerCodexServerRequest(input, "1", "mcpServer/elicitation/request", {
      _meta: { codex_approval_kind: "mcp_tool_call" },
    });
    expect(events).toEqual([]);
    expect(answer).toEqual({ action: "accept", content: null });
  });
});

describe("Codex approval requests under stricter modes", () => {
  const ask = async (mode: RuntimeMode, method: string, optionId: string) => {
    const { input, events } = makeHarnessInput(mode);
    const pending = answerCodexServerRequest(input, "1", method, { permissions: PERMISSIONS });
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested", approvalKind: "permission" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId });
    return pending;
  };

  it.each(["approval-required", "auto-accept-edits", "auto"] as const)(
    "asks for a command in %s and returns the chosen decision",
    async (mode) => {
      expect(await ask(mode, "item/commandExecution/requestApproval", "decline")).toEqual({
        decision: "decline",
      });
    },
  );

  it("asks for a file change in approval-required", async () => {
    expect(await ask("approval-required", "item/fileChange/requestApproval", "accept")).toEqual({
      decision: "accept",
    });
  });

  it("asks for a file change Codex escalates in auto-accept-edits, since its sandbox refused it", async () => {
    const { input, events } = makeHarnessInput("auto-accept-edits");
    const pending = answerCodexServerRequest(input, "1", "item/fileChange/requestApproval", {});
    await Promise.resolve();
    expect(events[0]).toMatchObject({ kind: "approval.requested", title: "Approve file changes" });
    if (events[0]?.kind === "approval.requested") events[0].resolve({ optionId: "accept" });
    expect(await pending).toEqual({ decision: "accept" });
  });

  it("grants requested permissions for the session when approved for the session", async () => {
    expect(await ask("auto", "item/permissions/requestApproval", "acceptForSession")).toEqual({
      permissions: PERMISSIONS,
      scope: "session",
    });
  });

  it("answers an empty grant when permissions are declined", async () => {
    expect(await ask("auto", "item/permissions/requestApproval", "decline")).toEqual({
      permissions: {},
    });
  });

  it("declines a non-approval MCP elicitation instead of answering empty", async () => {
    const { input, events } = makeHarnessInput("full-access");
    const answer = await answerCodexServerRequest(input, "1", "mcpServer/elicitation/request", {
      message: "Pick",
    });
    expect(events).toEqual([]);
    expect(answer).toEqual({ action: "decline", content: null });
  });

  it("answers an unknown server request with an empty object", async () => {
    const { input } = makeHarnessInput("full-access");
    expect(await answerCodexServerRequest(input, "1", "item/tool/call", {})).toEqual({});
  });
});
