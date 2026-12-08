import { describe, expect, it } from "bun:test";
import { buildClaudeMcpConfigArg } from "../../src/providers/claudeMcpAndSteer.ts";
import { buildCodexMcpConfig } from "../../src/providers/codexHelpers.ts";
import { DEFAULT_ASK_PARENT_TIMEOUT_MS } from "../../src/services/agent/agentBounceOps.ts";

const mcp = {
  url: "http://127.0.0.1:1/mcp",
  authorizationHeader: "Bearer x",
  threadId: "t1",
  offersQuestionTool: true,
};

describe("Scuttle MCP tool timeout", () => {
  it("lets Claude block for the longest question Scuttle holds open", () => {
    const config: unknown = JSON.parse(buildClaudeMcpConfigArg(mcp) ?? "{}");
    expect(config).toHaveProperty("mcpServers.scuttle.timeout");
    const scuttle = JSON.stringify(config).match(/"timeout":(\d+)/)?.[1];
    expect(Number(scuttle)).toBeGreaterThan(DEFAULT_ASK_PARENT_TIMEOUT_MS);
  });

  it("lets Codex block for the longest question Scuttle holds open", () => {
    const seconds = JSON.stringify(buildCodexMcpConfig(mcp)).match(/"tool_timeout_sec":(\d+)/)?.[1];
    expect(Number(seconds)).toBeGreaterThan(DEFAULT_ASK_PARENT_TIMEOUT_MS / 1_000);
  });
});
