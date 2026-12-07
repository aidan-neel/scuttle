import { describe, expect, it } from "bun:test";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { AGENT_ORCHESTRATION_GUIDELINES } from "../../src/services/agent/agentOrchestration.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { AGENT_VOICE_GUIDELINES } from "../../src/services/agent/agentVoice.ts";

const instructions = defaultInstructionsMd("Demo", "demo", "/tmp/demo");

describe("default bot instructions", () => {
  it("does quick work directly and fans out only when work splits", () => {
    expect(instructions).toContain("**Hands-On First**");
    expect(instructions).toContain("a single-file edit");
    expect(instructions).toContain("**Fan Out When Work Splits**");
    expect(instructions).toContain("`scuttle_delegate_task`");
    expect(instructions).not.toContain("hand the exploring and the work");
    expect(AGENT_VOICE_GUIDELINES).toContain("Be hands-on, then fan out.");
    expect(AGENT_VOICE_GUIDELINES).not.toContain("don't explore in your own thread first");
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
