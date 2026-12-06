import { afterAll, beforeAll, expect, test } from "bun:test";

import pkg from "../package.json" with { type: "json" };
import { compileIsolatedBinary, type IsolatedBinary } from "./compiledBinary.ts";

let binary: IsolatedBinary;

beforeAll(async () => {
  binary = await compileIsolatedBinary();
}, 60_000);

afterAll(() => binary.cleanup());

const run = (argv: string[]) =>
  Bun.spawnSync([binary.bin, ...argv], { cwd: binary.cwd, env: binary.env });

test("the compiled binary prints help and the package version", () => {
  const help = run(["--help"]);
  const version = run(["--version"]);

  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain("serve");
  expect(help.stdout.toString()).toContain("pair");
  expect(version.stdout.toString().trim()).toBe(pkg.version);
});

test("the compiled binary refuses to run the MCP stdio bridge without an endpoint", () => {
  const bridge = run(["mcp-stdio-bridge"]);

  expect(bridge.exitCode).toBe(2);
  expect(bridge.stderr.toString()).toBe("SCUTTLE_MCP_ENDPOINT is required.\n");
});

test("the compiled binary relays MCP stdio lines to the Scuttle MCP endpoint", async () => {
  const seen: { authorization: string | null; body: unknown }[] = [];
  const mcp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      if (request.method !== "POST") return new Response(null, { status: 204 });

      const body = await request.json();

      seen.push({ authorization: request.headers.get("authorization"), body });

      return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
    },
  });

  try {
    const bridge = Bun.spawn([binary.bin, "mcp-stdio-bridge"], {
      cwd: binary.cwd,
      env: {
        ...binary.env,
        SCUTTLE_MCP_ENDPOINT: `http://127.0.0.1:${mcp.port}/mcp`,
        SCUTTLE_MCP_AUTHORIZATION: "Bearer test",
      },
      stdin: "pipe",
      stdout: "pipe",
    });

    bridge.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    await bridge.stdin.end();

    expect(await bridge.exited).toBe(0);
    expect(JSON.parse(await new Response(bridge.stdout).text())).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { tools: [] },
    });
    expect(seen).toEqual([
      { authorization: "Bearer test", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
    ]);
  } finally {
    await mcp.stop(true);
  }
});

test("the compiled binary's MCP stdio bridge delivers a large response in full", async () => {
  const result = "x".repeat(2_000_000);
  const mcp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) =>
      request.method === "POST"
        ? Response.json({ jsonrpc: "2.0", id: 1, result })
        : new Response(null, { status: 204 }),
  });

  try {
    const bridge = Bun.spawn([binary.bin, "mcp-stdio-bridge"], {
      cwd: binary.cwd,
      env: { ...binary.env, SCUTTLE_MCP_ENDPOINT: `http://127.0.0.1:${mcp.port}/mcp` },
      stdin: "pipe",
      stdout: "pipe",
    });

    bridge.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    await bridge.stdin.end();
    await Bun.sleep(500);

    const output = await new Response(bridge.stdout).text();

    expect(await bridge.exited).toBe(0);
    expect(JSON.parse(output).result).toHaveLength(result.length);
  } finally {
    await mcp.stop(true);
  }
});
