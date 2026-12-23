import { describe, expect, it } from "bun:test";
import { BuiltInAgentModelRole, isMultiSeatRole, MODEL_TIER_SIZES } from "@scuttle/contracts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { DELEGATION_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import { AGENT_ORCHESTRATION_GUIDELINES } from "../../src/services/agent/agentOrchestration.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const STACK_ROLES = [...MODEL_TIER_SIZES, "review", "panel", "council"];
const instructions = defaultInstructionsMd("Demo", "demo", "/tmp/demo");

describe("model stack orchestration", () => {
  it("gives leads responsibility for worktree selection and preserving local edits", () => {
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("Manage branches and worktrees yourself.");
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("scuttle_worktree_status");
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain(
      "Never move uncommitted changes without permission.",
    );
  });

  it.each([
    ["live guidelines", AGENT_ORCHESTRATION_GUIDELINES],
    ["default instructions", instructions],
  ])("names every stack role and the delegate-by-default rule in the %s", (_name, text) => {
    for (const role of STACK_ROLES) expect(text).toContain(`\`${role}\``);
    expect(text).toContain("Delegate every concrete task to workers");
    expect(text).toContain("Start at most two workers together");
    expect(text).toContain("Never delegate recursively unless the brief explicitly allows it.");
    expect(text).toContain("never wrote the code");
    expect(text).toContain("expensive uncommitted worktree state or a live process");
    expect(text).not.toContain("—");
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
