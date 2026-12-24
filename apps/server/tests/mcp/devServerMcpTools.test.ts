import { describe, expect, it } from "bun:test";
import {
  DEV_SERVER_MCP_TOOL_NAMES,
  type DevServerMcpDeps,
  type DevServerStartInput,
  dispatchDevServerMcpTool,
  type TunnelRow,
} from "../../src/mcp/devServerMcpTools.ts";
import { session } from "../support/threadOrchestrationHarness.ts";

const makeDeps = (overrides: Partial<DevServerMcpDeps> = {}) => {
  const starts: Array<DevServerStartInput> = [];
  const deps: DevServerMcpDeps = {
    startDevServer: async (input) => {
      starts.push(input);
      return {
        id: "ds-1",
        name: "web",
        status: "starting",
        url: null,
        port: null,
        cwd: input.cwd,
        reused: false,
      };
    },
    listDevServers: async () => [
      {
        id: "ds-1",
        name: "web",
        status: "running",
        url: "http://localhost:5173",
        port: 5173,
        cwd: "/repo",
      },
    ],
    listTunnels: async () => [
      { id: "tn-1", label: "Web", status: "open", localUrl: "http://localhost:9000" },
    ],
    devServerLogs: async () => ({
      lines: [
        { stream: "stdout", text: "ready" },
        { stream: "stderr", text: "warn" },
      ],
      truncated: true,
    }),
    stopDevServer: async (id) => ({ id, status: "stopped" }),
    openTunnel: async () => ({
      id: "tn-1",
      label: "Web",
      status: "open",
      localUrl: "http://localhost:9000",
      reused: true,
    }),
    threadContext: () => ({ projectId: "proj-1", cwd: "/repo" }),
    ...overrides,
  };
  return { deps, starts };
};

const call = (name: string, args: Record<string, unknown>, deps: DevServerMcpDeps) =>
  dispatchDevServerMcpTool(name, args, session, deps);

describe("dev server MCP tools", () => {
  it("names every tool", () => {
    expect(DEV_SERVER_MCP_TOOL_NAMES).toEqual([
      "scuttle_dev_server_start",
      "scuttle_dev_server_list",
      "scuttle_dev_server_logs",
      "scuttle_dev_server_stop",
      "scuttle_dev_server_tunnel",
    ]);
  });

  it("defaults cwd to the thread folder and adds a hint while starting", async () => {
    const { deps, starts } = makeDeps();
    const result = await call("scuttle_dev_server_start", { command: "bun dev" }, deps);

    expect(starts[0]).toMatchObject({
      cwd: "/repo",
      projectId: "proj-1",
      threadId: session.threadId,
    });
    expect(result).toEqual({
      id: "ds-1",
      name: "web",
      status: "starting",
      url: null,
      port: null,
      reused: false,
      next: "Call scuttle_dev_server_logs to watch it start.",
    });
  });

  it("keeps an explicit cwd and omits the hint when running and reused", async () => {
    const { deps, starts } = makeDeps({
      startDevServer: async (input) => ({
        id: "ds-1",
        name: "web",
        status: "running",
        url: "http://localhost:5173",
        port: 5173,
        cwd: input.cwd,
        reused: true,
      }),
    });
    const result = await call(
      "scuttle_dev_server_start",
      { command: "bun dev", cwd: "/other" },
      deps,
    );

    expect(starts).toHaveLength(0);
    expect(result).toEqual({
      id: "ds-1",
      name: "web",
      status: "running",
      url: "http://localhost:5173",
      port: 5173,
      reused: true,
    });
  });

  it("rejects a missing command and a bad port", async () => {
    const { deps } = makeDeps();

    await expect(call("scuttle_dev_server_start", {}, deps)).rejects.toThrow();
    await expect(
      call("scuttle_dev_server_start", { command: "bun dev", port: 70000 }, deps),
    ).rejects.toThrow();
    await expect(call("scuttle_dev_server_tunnel", { port: 0 }, deps)).rejects.toThrow();
  });

  it("fails when no cwd is available", async () => {
    const { deps } = makeDeps({ threadContext: () => null });

    await expect(call("scuttle_dev_server_start", { command: "bun dev" }, deps)).rejects.toThrow(
      "cwd is required",
    );
  });

  it("lists compact servers and tunnels", async () => {
    const { deps } = makeDeps();

    expect(await call("scuttle_dev_server_list", {}, deps)).toEqual({
      servers: [
        {
          id: "ds-1",
          name: "web",
          status: "running",
          url: "http://localhost:5173",
          port: 5173,
          cwd: "/repo",
        },
      ],
      tunnels: [{ id: "tn-1", label: "Web", status: "open", localUrl: "http://localhost:9000" }],
    });
  });

  it("reports why a server crashed when it starts and when it is listed", async () => {
    const crashed = {
      id: "ds-1",
      name: "web",
      status: "crashed",
      url: null,
      port: null,
      cwd: "/repo",
      error: "Exited with code 1. Last output:\nboom",
    };
    const { deps } = makeDeps({
      startDevServer: async () => crashed,
      listDevServers: async () => [crashed],
    });

    expect(await call("scuttle_dev_server_start", { command: "bun dev" }, deps)).toMatchObject({
      status: "crashed",
      error: crashed.error,
    });
    expect(await call("scuttle_dev_server_list", {}, deps)).toMatchObject({ servers: [crashed] });
  });

  it("formats logs as stream-prefixed lines and validates tail", async () => {
    const { deps } = makeDeps();

    expect(await call("scuttle_dev_server_logs", { id: "ds-1", tail: 10 }, deps)).toEqual({
      id: "ds-1",
      lines: ["stdout: ready", "stderr: warn"],
      truncated: true,
    });
    await expect(
      call("scuttle_dev_server_logs", { id: "ds-1", tail: 501 }, deps),
    ).rejects.toThrow();
  });

  it("stops a server by id", async () => {
    const { deps } = makeDeps();

    expect(await call("scuttle_dev_server_stop", { id: "ds-1" }, deps)).toEqual({
      id: "ds-1",
      status: "stopped",
    });
  });

  it("returns a markdown link and passes reused through for a tunnel", async () => {
    const { deps } = makeDeps();
    const result = (await call("scuttle_dev_server_tunnel", { port: 3000 }, deps)) as Record<
      string,
      unknown
    >;

    expect(result).toMatchObject({
      id: "tn-1",
      status: "open",
      localUrl: "http://localhost:9000",
      reused: true,
      markdown: "[Web](http://localhost:9000)",
    });
    expect(result.error).toBeUndefined();
  });

  it("includes the error when a tunnel failed", async () => {
    const failed: TunnelRow = {
      id: "tn-2",
      label: "Web",
      status: "error",
      localUrl: "http://localhost:9001",
      error: "ssh refused",
    };
    const { deps } = makeDeps({ openTunnel: async () => failed });

    expect(await call("scuttle_dev_server_tunnel", { port: 3000 }, deps)).toMatchObject({
      status: "error",
      error: "ssh refused",
    });
  });

  it("rejects an unknown tool", async () => {
    const { deps } = makeDeps();

    await expect(call("scuttle_dev_server_nope", {}, deps)).rejects.toThrow(
      "Unknown dev server tool",
    );
  });
});
