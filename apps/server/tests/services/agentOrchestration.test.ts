import { describe, expect, it } from "bun:test";
import { BuiltInAgentModelRole, isMultiSeatRole, MODEL_TIER_SIZES } from "@scuttle/contracts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { DELEGATION_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import { AGENT_ORCHESTRATION_GUIDELINES } from "../../src/services/agent/agentOrchestration.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const STACK_ROLES = [...MODEL_TIER_SIZES, "review", "panel", "council"];

describe("model stack orchestration", () => {
  it("gives leads responsibility for worktree selection and preserving local edits", () => {
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("Manage branches and worktrees yourself.");
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("scuttle_worktree_status");
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain(
      "Never move uncommitted changes without permission.",
    );
  });

  it("names every stack role and the delegate-by-default rule", () => {
    const text = AGENT_ORCHESTRATION_GUIDELINES;
    for (const role of STACK_ROLES) expect(text).toContain(`\`${role}\``);
    expect(text).toContain("Delegate every concrete task to workers with `scuttle_delegate_task`.");
    expect(text).toContain("No workflow command is needed.");
    expect(text).toContain("Stay inline only for casual chat, quick answers from context");
    expect(text).toContain("Start at most two workers together");
    expect(text).toContain("Never delegate recursively unless the brief explicitly allows it.");
    expect(text).toContain("never wrote the code");
    expect(text).toContain("expensive uncommitted worktree state or a live process");
    expect(text).not.toContain("—");
  });

  it("sends simple tasks to the medium tier, complex ones to high, and design to Bard first", () => {
    const text = AGENT_ORCHESTRATION_GUIDELINES;
    expect(text).toContain("Size each worker to its task.");
    expect(text).toContain(
      "`medium` for simple, bounded or routine tasks (small edits, lookups, tests, config, copy changes)",
    );
    expect(text).toContain("`high` for complex coding, debugging, design");
    expect(text).toContain("Bard first, then Paper, then code");
    expect(text).toContain("used rarely and only when strictly required");
  });

  it("asks for a fresh worker when the captain wakes to results that need fixes", () => {
    expect(DELEGATION_WAKEUP_PROMPT).toContain("Start a fresh worker");
    expect(DELEGATION_WAKEUP_PROMPT).not.toContain("send it scuttle_task_message");
  });

  it("offers every contract role on the delegate tool", () => {
    const tool = SCUTTLE_MCP_TOOLS.find((t) => t.name === "scuttle_delegate_task");
    expect(tool?.inputSchema).toMatchObject({
      properties: {
        role: {
          anyOf: [
            { enum: [...BuiltInAgentModelRole.literals] },
            { pattern: expect.stringContaining("custom:") },
          ],
        },
      },
    });
    expect(BuiltInAgentModelRole.literals.filter(isMultiSeatRole)).toEqual(["panel", "council"]);
  });

  it("reaches agents whose stored instructions predate it", async () => {
    const crew: CrewHarness = await makeCrewHarness();
    try {
      crew.db
        .query("UPDATE agents SET instructions_md = 'Old rules.' WHERE id = ?")
        .run(crew.agent.id);
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Hello" }));
      await until(() => crew.prompts.length > 0);
      const context = crew.prompts[0]!;
      expect(context).toContain(AGENT_ORCHESTRATION_GUIDELINES);
      expect(context.indexOf(AGENT_ORCHESTRATION_GUIDELINES)).toBeLessThan(
        context.indexOf("Old rules."),
      );
    } finally {
      await crew.dispose();
    }
  });
});
