import { describe, expect, it } from "bun:test";
import {
  DELEGATION_MCP_TOOL_NAMES,
  dispatchDelegationMcpTool,
} from "../../src/mcp/delegationMcpTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import type { TaskStatusMcpResult } from "../../src/mcp/ScuttleMcpServer.ts";

const statusOf = (delegationId: string, status: string): TaskStatusMcpResult => ({
  delegationId,
  childThreadId: `child-${delegationId}`,
  status,
  link: `[X](scuttle-thread://child-${delegationId})`,
});

const fakeClock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
};

describe("delegation MCP tools", () => {
  it("registers scuttle_task_wait and scuttle_task_message in the tool list", () => {
    for (const name of DELEGATION_MCP_TOOL_NAMES) expect(SCUTTLE_MCP_TOOL_NAMES).toContain(name);
  });

  it("returns as soon as every waited task stops running", async () => {
    const clock = fakeClock();
    let polls = 0;
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_wait",
      { delegationIds: ["a", "b"] },
      {
        ...clock,
        status: async (id) => statusOf(id, id === "a" || polls++ >= 4 ? "completed" : "running"),
        message: async () => null,
        answer: async () => null,
        ask: async () => null,
      },
    );
    expect(result).toEqual({
      timedOut: false,
      tasks: [statusOf("a", "completed"), statusOf("b", "completed")],
    });
    expect(clock.now()).toBeLessThan(10_000);
  });

  it("treats a worker waiting on its parent as settled so the parent can answer", async () => {
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_wait",
      { delegationIds: ["a"] },
      {
        ...fakeClock(),
        status: async (id) => statusOf(id, "waiting_parent"),
        message: async () => null,
        answer: async () => null,
        ask: async () => null,
      },
    );
    expect(result).toMatchObject({ timedOut: false });
  });

  it("reports timedOut with the latest status when a worker outlives the timeout", async () => {
    const clock = fakeClock();
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_wait",
      { delegationIds: ["a"], timeoutSeconds: 5 },
      {
        ...clock,
        status: async (id) => statusOf(id, "running"),
        message: async () => null,
        answer: async () => null,
        ask: async () => null,
      },
    );
    expect(result).toEqual({ timedOut: true, tasks: [statusOf("a", "running")] });
    expect(clock.now()).toBe(5_000);
  });

  it("rejects an empty or oversized delegation list and timeouts past the cap", async () => {
    const deps = {
      ...fakeClock(),
      status: async () => statusOf("a", "running"),
      message: async () => null,
      answer: async () => null,
      ask: async () => null,
    };
    await expect(
      dispatchDelegationMcpTool("scuttle_task_wait", { delegationIds: [] }, deps),
    ).rejects.toThrow();
    await expect(
      dispatchDelegationMcpTool(
        "scuttle_task_wait",
        { delegationIds: ["a"], timeoutSeconds: 601 },
        deps,
      ),
    ).rejects.toThrow();
  });

  it("sends a follow-up and returns the reopened task status", async () => {
    const sent: Array<[string, string]> = [];
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_message",
      { delegationId: "a", message: "Also strip env." },
      {
        status: async (id) => statusOf(id, "running"),
        message: async (id, message) => void sent.push([id, message]),
        answer: async () => null,
        ask: async () => null,
      },
    );
    expect(sent).toEqual([["a", "Also strip env."]]);
    expect(result).toEqual(statusOf("a", "running"));
  });

  it("returns early when one worker asks a question while another still runs", async () => {
    const clock = fakeClock();
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_wait",
      { delegationIds: ["a", "b"] },
      {
        ...clock,
        status: async (id) => statusOf(id, id === "a" ? "waiting_parent" : "running"),
        message: async () => null,
        answer: async () => null,
        ask: async () => null,
      },
    );
    expect(result).toMatchObject({ timedOut: false });
    expect(clock.now()).toBe(0);
  });

  it("delivers an answer and returns the resumed task status", async () => {
    const answers: Array<[string, string]> = [];
    const result = await dispatchDelegationMcpTool(
      "scuttle_task_answer",
      { delegationId: "a", answer: "Use HEAD only." },
      {
        status: async (id) => statusOf(id, "running"),
        message: async () => null,
        answer: async (id, answer) => void answers.push([id, answer]),
        ask: async () => null,
      },
    );
    expect(answers).toEqual([["a", "Use HEAD only."]]);
    expect(result).toEqual(statusOf("a", "running"));
  });
});
