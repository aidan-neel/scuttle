import { describe, expect, it } from "bun:test";
import { MAX_WAIT_SECONDS } from "../../src/mcp/delegationMcpTools.ts";
import { buildClaudeMcpConfigArg } from "../../src/providers/claudeMcpAndSteer.ts";
import { buildCodexMcpConfig } from "../../src/providers/codexHelpers.ts";

const mcp = {
  url: "http://127.0.0.1:1/mcp",
  authorizationHeader: "Bearer x",
  threadId: "t1",
};

describe("Scuttle MCP tool timeout", () => {
  it("lets Claude block for the longest task wait Scuttle offers", () => {
    const config: unknown = JSON.parse(buildClaudeMcpConfigArg(mcp) ?? "{}");
    expect(config).toHaveProperty("mcpServers.scuttle.timeout");
    const scuttle = JSON.stringify(config).match(/"timeout":(\d+)/)?.[1];
    expect(Number(scuttle)).toBeGreaterThan(MAX_WAIT_SECONDS * 1_000);
  });

  it("lets Codex block for the longest task wait Scuttle offers", () => {
    const seconds = JSON.stringify(buildCodexMcpConfig(mcp)).match(/"tool_timeout_sec":(\d+)/)?.[1];
    expect(Number(seconds)).toBeGreaterThan(MAX_WAIT_SECONDS);
  });
});
