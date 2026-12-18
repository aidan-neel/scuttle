import { describe, expect, it } from "bun:test";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { AGENT_ORCHESTRATION_GUIDELINES } from "../../src/services/agent/agentOrchestration.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { AGENT_VOICE_GUIDELINES } from "../../src/services/agent/agentVoice.ts";

const instructions = defaultInstructionsMd("Demo", "demo", "/tmp/demo");

describe("default bot instructions", () => {
  it("delegates every concrete task without a workflow command in new and existing bot guidance", () => {
    for (const text of [instructions, AGENT_VOICE_GUIDELINES, AGENT_ORCHESTRATION_GUIDELINES]) {
      expect(text).toContain(
        "Delegate every concrete task to workers with `scuttle_delegate_task`.",
      );
      expect(text).toContain("No workflow command is needed.");
      expect(text).toContain("Stay inline only for casual chat, quick answers from context");
      expect(text).not.toMatch(/work inline by default|explicit workflow|authorized workflow/i);
    }
  });

  it("sends simple tasks to the medium tier and complex ones to high", () => {
    for (const text of [instructions, AGENT_ORCHESTRATION_GUIDELINES]) {
      expect(text).toContain("Size each worker to its task.");
      expect(text).toContain(
        "`medium` for simple, bounded or routine tasks (small edits, lookups, tests, config, copy changes)",
      );
      expect(text).toContain("`high` for complex coding, debugging, design");
      expect(text).toContain("used rarely and only when strictly required");
    }
  });

  it("asks for short orchestrator replies that name the worker, role, and return point", () => {
    for (const text of [instructions, AGENT_VOICE_GUIDELINES]) {
      expect(text).toMatch(/[Tt]wo to four plain sentences/);
      expect(text).toContain("I'll come back with the PR once CI is green and review is clean.");
      expect(text).toMatch(/which worker.*role.*why/s);
    }
    expect(instructions).toContain("Never poll or narrate each step");
  });

  it("announces the dispatch in one short line before starting the worker", () => {
    const announce = "I'm going to dispatch a design worker to fix the tab widths.";
    for (const text of [instructions, AGENT_VOICE_GUIDELINES]) {
      expect(text).toContain(announce);
      expect(text).toMatch(/one or two short sentences saying what you're about to do/);
    }
    expect(AGENT_VOICE_GUIDELINES).toContain("then call `scuttle_delegate_task`");
    expect(AGENT_VOICE_GUIDELINES).toContain("without repeating it");
    expect(AGENT_VOICE_GUIDELINES).toContain("Never narrate play-by-play");
    expect(AGENT_VOICE_GUIDELINES).toContain("Apart from the announce line before a dispatch");
    expect(AGENT_VOICE_GUIDELINES).not.toContain("one final, permanent message");
    expect(AGENT_VOICE_GUIDELINES).not.toContain("The one exception");
  });

  it("documents the live browser toolkit", () => {
    expect(instructions).toContain("## Live Browser");
    for (const tool of [
      "scuttle_preview_open",
      "scuttle_preview_snapshot",
      "scuttle_preview_click",
      "scuttle_preview_fill",
      "scuttle_preview_scroll",
      "scuttle_preview_press_key",
      "scuttle_preview_history",
      "scuttle_preview_evaluate",
      "scuttle_preview_close",
      "scuttle_send_image",
    ])
      expect(instructions).toContain(`\`${tool}\``);
    expect(instructions).toContain("console errors");
    expect(instructions).toContain("https://");
  });

  it("names companion tools that the MCP server really exposes", () => {
    const named = [...instructions.matchAll(/`(scuttle_[a-z_]+)`/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(15);
    for (const tool of named) expect(SCUTTLE_MCP_TOOL_NAMES).toContain(tool!);
    for (const tool of [
      "scuttle_memory_save",
      "scuttle_scratchpad_write",
      "scuttle_schedule_task",
      "scuttle_pr_watch",
      "scuttle_pr_ci_logs",
      "scuttle_viz_render",
    ])
      expect(named).toContain(tool);
  });

  it("sends design variants to Bard first, then Paper, then code", () => {
    for (const text of [instructions, AGENT_ORCHESTRATION_GUIDELINES]) {
      expect(text).toMatch(/Bard first, then Paper, then code/);
      expect(text).not.toContain("Paper variants");
    }
  });

  it("stays short and free of em dashes", () => {
    expect(instructions.split("\n").length).toBeLessThan(45);
    expect(instructions).not.toContain("—");
  });
});
