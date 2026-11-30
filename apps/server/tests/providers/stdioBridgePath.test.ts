import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  DEFAULT_ACP_STDIO_BRIDGE_PATH,
  resolveStdioBridgePath,
} from "../../src/providers/acpMcp.ts";

const resolveWith = (moduleDir: string, existing: string) =>
  resolveStdioBridgePath(moduleDir, (path) => path === existing);

describe("ACP stdio MCP bridge path", () => {
  it("points at the source bridge when running from source", () => {
    expect(DEFAULT_ACP_STDIO_BRIDGE_PATH).toEndWith(NodePath.join("src", "mcp", "stdioBridge.ts"));
    expect(NodeFS.existsSync(DEFAULT_ACP_STDIO_BRIDGE_PATH)).toBe(true);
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
