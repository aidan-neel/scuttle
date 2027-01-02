import { describe, expect, it } from "bun:test";
import { BuiltInAgentModelRole, isMultiSeatRole, MODEL_TIER_SIZES } from "@scuttle/contracts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  CAPTAIN_WAKEUP_PROMPT,
  DELEGATION_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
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

  it("names every stack role and gives all work to workers", () => {
    const text = AGENT_ORCHESTRATION_GUIDELINES;
    for (const role of STACK_ROLES) expect(text).toContain(`\`${role}\``);
    expect(text).toContain("You coordinate; workers do the work.");
    expect(text).toContain("Give every code change, file read, command and web lookup to a worker");
    expect(text).toContain("unless the user asks you to do it yourself");
    expect(text).not.toMatch(/work inline|do small follow-ups/i);
    expect(text).toContain("Never delegate recursively unless the brief explicitly allows it.");
    expect(text).toContain("never wrote the code");
    expect(text).toContain("Dispatch promptly with a self-contained brief");
    expect(text).toContain("Don't explore first: tell the worker what to find out.");
    expect(text).toContain("expensive uncommitted worktree state or a live process");
    expect(text).not.toContain("—");
  });

  it("starts one worker per independent task", () => {
    const text = AGENT_ORCHESTRATION_GUIDELINES;
    expect(text).toContain("Start at most one worker per independent task");
    expect(text).not.toMatch(/in parallel workers|at most two workers/);
  });

  it("tells leads how a run's limits show up", () => {
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain(
      "Scuttle caps each run's spend, turns, review rounds and workers.",
    );
    expect(AGENT_ORCHESTRATION_GUIDELINES).toContain("the run is paused, end your turn");
  });

  it("splits the work evenly by context when the user asks for several models", () => {
    const text = AGENT_ORCHESTRATION_GUIDELINES;
    expect(text).toContain('"across 3 models" (any number), start that many workers together');
    expect(text).toContain("each on a different model set with `providerId` and `model`");
    expect(text).toContain("evenly by effort with no overlap");
    expect(text).toContain("keeping work that shares files or context together");
    expect(text).toContain("start fewer and say so");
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

  it("bounds review and trusts passing final checks at dispatch and settlement", () => {
    for (const text of [
      AGENT_ORCHESTRATION_GUIDELINES,
      CAPTAIN_WAKEUP_PROMPT,
      DELEGATION_WAKEUP_PROMPT,
    ]) {
      expect(text).toContain("skip separate review and verification");
      expect(text).toContain("requested review, panel or council");
      expect(text).toContain("high-risk, cross-cutting or ambiguous");
      expect(text).toContain("doubts, needs_review or incomplete checks");
      expect(text).toContain("Never rerun checks inline");
      expect(text).toContain("at most one focused review and fix pass");
      expect(text).toContain("Stop reviewing once targeted fixes pass");
    }
  });

  it("asks for a fresh worker when the captain wakes to results that need fixes", () => {
    for (const prompt of [CAPTAIN_WAKEUP_PROMPT, DELEGATION_WAKEUP_PROMPT]) {
      expect(prompt).toContain("Start a fresh worker");
      expect(prompt).not.toContain("send it scuttle_task_message");
    }
    expect(CAPTAIN_WAKEUP_PROMPT).not.toContain("Do what is small yourself");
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
