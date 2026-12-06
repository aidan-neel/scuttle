import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { MCP_STDIO_BRIDGE_COMMAND } from "../../src/mcp/stdioBridge.ts";
import {
  DEFAULT_ACP_STDIO_BRIDGE_ARGS,
  resolveStdioBridgeArgs,
  resolveStdioBridgePath,
} from "../../src/providers/acpMcp.ts";

const resolveWith = (moduleDir: string, existing: string) =>
  resolveStdioBridgePath(moduleDir, (path) => path === existing);

describe("ACP stdio MCP bridge path", () => {
  it("points at the source bridge when running from source", () => {
    const [bridge = ""] = DEFAULT_ACP_STDIO_BRIDGE_ARGS;
    expect(DEFAULT_ACP_STDIO_BRIDGE_ARGS).toHaveLength(1);
    expect(bridge).toEndWith(NodePath.join("src", "mcp", "stdioBridge.ts"));
    expect(NodeFS.existsSync(bridge)).toBe(true);
  });

  it("runs the bridge subcommand when the server is compiled into a standalone binary", () => {
    expect(resolveStdioBridgeArgs("/$bunfs/root", () => true)).toEqual([MCP_STDIO_BRIDGE_COMMAND]);
    expect(resolveStdioBridgeArgs("B:\\~BUN\\root", () => true)).toEqual([
      MCP_STDIO_BRIDGE_COMMAND,
    ]);
  });

  it("uses the bundled sibling when the server runs from wsl-server/server.mjs", () => {
    const bridge = NodePath.resolve("/app/wsl-server/stdioBridge.mjs");
    expect(resolveWith(NodePath.resolve("/app/wsl-server"), bridge)).toBe(bridge);
  });

  it("uses wsl-server's bridge when the server is embedded in bun/index.js", () => {
    const bridge = NodePath.resolve("/app/wsl-server/stdioBridge.mjs");
    expect(resolveWith(NodePath.resolve("/app/bun"), bridge)).toBe(bridge);
  });
});
