import { describe, expect, it } from "bun:test";
import {
  DELEGATION_MCP_TOOL_NAMES,
  dispatchDelegationMcpTool,
} from "../../src/mcp/delegationMcpTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import type { TaskStatusMcpResult } from "../../src/mcp/delegationMcpTypes.ts";

const statusOf = (delegationId: string, status: string): TaskStatusMcpResult => ({
  delegationId,
  childThreadId: `child-${delegationId}`,
  status,
  link: `[X](scuttle-thread://child-${delegationId})`,
});

const allowAll = { assertDelegation: () => undefined };

const unexpectedSteer = async (): Promise<never> => {
  throw new Error("steer was not expected");
};
const unexpectedMessage = async (): Promise<never> => {
  throw new Error("message was not expected");
};
const unexpectedApprove = async (): Promise<never> => {
  throw new Error("approve was not expected");
};

describe("delegation MCP tools", () => {
  it("registers every delegation tool and offers no blocking wait", () => {
    expect(SCUTTLE_MCP_TOOL_NAMES.filter((name) => name.startsWith("scuttle_task_"))).toEqual([
      "scuttle_task_status",
      "scuttle_task_cancel",
      "scuttle_task_answer",
      "scuttle_task_approve",
      "scuttle_task_message",
      "scuttle_task_steer",
    ]);
    for (const name of DELEGATION_MCP_TOOL_NAMES) expect(SCUTTLE_MCP_TOOL_NAMES).toContain(name);
  });

  it("sends a message and returns the task status with its delivery", async () => {
    const sent: Array<[string, string]> = [];
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_message",
      { delegationId: "a", message: "Also strip env." },
      {
        guard: allowAll,
        status: async (id) => statusOf(id, "running"),
        message: async (id, message) => {
          sent.push([id, message]);
          return { delivery: "queued" };
        },
        steer: unexpectedSteer,
        answer: async () => null,
        approve: unexpectedApprove,
        ask: async () => null,
      },
    );
    expect(sent).toEqual([["a", "Also strip env."]]);
    expect(result).toEqual({ ...statusOf("a", "running"), delivery: "queued" });
  });

  it("delivers an answer and returns the resumed task status", async () => {
    const answers: Array<[string, string]> = [];
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_answer",
      { delegationId: "a", answer: "Use HEAD only." },
      {
        guard: allowAll,
        status: async (id) => statusOf(id, "running"),
        message: unexpectedMessage,
        steer: unexpectedSteer,
        answer: async (id, answer) => void answers.push([id, answer]),
        approve: unexpectedApprove,
        ask: async () => null,
      },
    );
    expect(answers).toEqual([["a", "Use HEAD only."]]);
    expect(result).toEqual(statusOf("a", "running"));
  });

  it("steers a running worker and returns the task status with its delivery", async () => {
    const steered: Array<[string, string]> = [];
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_steer",
      { delegationId: "a", message: "Drop the cache change." },
      {
        guard: allowAll,
        status: async (id) => statusOf(id, "running"),
        message: unexpectedMessage,
        steer: async (id, message) => void steered.push([id, message]),
        answer: async () => null,
        approve: unexpectedApprove,
        ask: async () => null,
      },
    );
    expect(steered).toEqual([["a", "Drop the cache change."]]);
    expect(result).toEqual({ ...statusOf("a", "running"), delivery: "new_turn" });
  });

  it("sends nothing to a worker the caller may not control", async () => {
    const sent: string[] = [];
    const deps = {
      guard: {
        assertDelegation: () => {
          throw new Error("blocked by policy");
        },
      },
      status: async (id: string) => statusOf(id, "running"),
      message: unexpectedMessage,
      steer: async (id: string) => void sent.push(id),
      answer: async (id: string) => void sent.push(id),
      approve: async (id: string) => void sent.push(id),
      ask: async () => null,
    };
    await expect(
      dispatchDelegationMcpTool("scuttle_task_message", { delegationId: "a", message: "x" }, deps),
    ).rejects.toThrow("blocked by policy");
    await expect(
      dispatchDelegationMcpTool("scuttle_task_answer", { delegationId: "a", answer: "x" }, deps),
    ).rejects.toThrow("blocked by policy");
    await expect(
      dispatchDelegationMcpTool(
        "scuttle_task_approve",
        { delegationId: "a", approvalId: "p1", decision: "allow" },
        deps,
      ),
    ).rejects.toThrow("blocked by policy");
    await expect(
      dispatchDelegationMcpTool("scuttle_task_steer", { delegationId: "a", message: "x" }, deps),
    ).rejects.toThrow("blocked by policy");
    expect(sent).toEqual([]);
  });
});
