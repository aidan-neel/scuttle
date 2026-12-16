import { describe, expect, it } from "bun:test";
import type { ScuttleVizSpec } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import { runStdioBridge } from "../../src/mcp/stdioBridge.ts";
import { decodeRpc, withHarness } from "../support/scuttleMcpHarness.ts";

describe("ScuttleMcpServer", () => {
  it("rejects missing or invalid Bearer tokens with 401 JSON-RPC error", () =>
    withHarness(async ({ handler, rpc }) => {
      const missing = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize" }, null);
      expect(missing.res.status).toBe(401);
      expect(missing.envelope?.error?.code).toBe(-32001);
      const invalid = await rpc({ jsonrpc: "2.0", id: 2, method: "ping" }, "Bearer bogus");
      expect(invalid.res.status).toBe(401);
      expect(invalid.envelope?.error?.code).toBe(-32001);
      const delUnauth = await handler(
        new Request("http://scuttle.local/mcp", { method: "DELETE" }),
      );
      expect(delUnauth.status).toBe(401);
    }));

  it("handles initialize, notifications/initialized, ping, DELETE, and lists the session's tools", () =>
    withHarness(async ({ handler, issued, rpc, registry }) => {
      const init = await rpc({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {} },
      });
      expect(init.res.status).toBe(200);
      const sessionId = init.res.headers.get("mcp-session-id") ?? "";
      expect(sessionId.length).toBeGreaterThan(0);
      expect(init.envelope?.result).toEqual({
        protocolVersion: "2025-03-26",
        serverInfo: { name: "scuttle", version: "1.0.0" },
        capabilities: { tools: {} },
      });

      const initialized = await rpc(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        issued.authorizationHeader,
        { "mcp-session-id": sessionId },
      );
      expect(initialized.res.status).toBe(202);
      expect((await rpc({ jsonrpc: "2.0", id: 2, method: "ping" })).envelope?.result).toEqual({});

      const list = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list" });
      const tools = Schema.decodeUnknownSync(
        Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
      )(list.envelope?.result).tools;
      expect(tools.map((t) => t.name)).toEqual(
        listSessionTools(SCUTTLE_MCP_TOOLS, { agentId: "agent-1" }).map((t) => t.name),
      );
      expect(tools.map((t) => t.name)).toContain("scuttle_tool_search");

      const del = await handler(
        new Request("http://scuttle.local/mcp", {
          method: "DELETE",
          headers: { authorization: issued.authorizationHeader, "mcp-session-id": sessionId },
        }),
      );
      expect(del.status).toBe(204);
      registry.revokeThread("thread-parent-1");
      expect((await rpc({ jsonrpc: "2.0", id: 4, method: "ping" })).res.status).toBe(401);
    }));

  it("validates scuttle_viz_render and scuttle_viz_update via ScuttleVizSpec", () =>
    withHarness(async ({ callTool, vizStore }) => {
      const validSpec: ScuttleVizSpec = {
        mode: "structured",
        title: "Latency Breakdown",
        subtitle: "Last 24h",
        takeaway: "Median tok/s rose 18% after streaming optimizations.",
        blocks: [
          {
            kind: "kpis",
            items: [
              {
                id: "kpi-pass",
                label: "Pass Rate",
                value: "94%",
                delta: "+4%",
                tone: "success",
                sparkline: [88, 90, 91, 94],
                filterKey: "status",
                filterValue: "pass",
              },
            ],
          },
          {
            kind: "chart",
            title: "Throughput by Model",
            chartType: "bar",
            unit: "tok/s",
            categories: ["Sonnet", "Codex"],
            series: [{ id: "tps", label: "Tokens/sec", tone: "primary", values: [142, 168] }],
            filterKey: "model",
          },
          {
            kind: "table",
            searchable: true,
            filterColumn: "status",
            columns: [
              { key: "model", label: "Model", kind: "text" },
              { key: "tps", label: "Tok/s", align: "right", kind: "bar" },
            ],
            rows: [
              {
                id: "r1",
                cells: { model: "claude-sonnet-4-5", tps: 142 },
                tone: "success",
                filterTags: { status: "pass", model: "Sonnet" },
                detail: "3 runs, 0 major reworks",
              },
            ],
          },
        ],
      };

      const renderRes = await callTool(10, "scuttle_viz_render", validSpec);
      expect(renderRes.isError).toBe(false);
      expect(renderRes.structuredContent.vizId).toBe("viz-1");
      expect(renderRes.structuredContent.mode).toBe("structured");

      const invalidRes = await callTool(11, "scuttle_viz_render", {
        mode: "structured",
        title: "Broken Chart",
        blocks: [{ kind: "chart", chartType: "pie", series: [] }],
      });
      expect(invalidRes.isError).toBe(true);
      expect(invalidRes.content[0]?.text).toContain("Invalid ScuttleVizSpec");
      expect(invalidRes.content[0]?.text).toContain("chartType");

      const updateRes = await callTool(12, "scuttle_viz_update", {
        vizId: "viz-1",
        title: "Updated Latency Breakdown",
      });
      expect(updateRes.isError).toBe(false);
      expect(updateRes.structuredContent.title).toBe("Updated Latency Breakdown");
      expect(vizStore.get("viz-1")?.title).toBe("Updated Latency Breakdown");

      const badUpdate = await callTool(13, "scuttle_viz_update", {
        vizId: "viz-1",
        spec: { mode: "sandbox", title: "Empty" },
      });
      expect(badUpdate.isError).toBe(true);
      expect(badUpdate.content[0]?.text).toContain("Invalid ScuttleVizSpec");
    }));

  it("joins measured telemetry across delegate -> task_status -> perf_record -> perf_query", () =>
    withHarness(async ({ callTool }) => {
      const caps = await callTool(20, "scuttle_capabilities", {});
      expect(caps.isError).toBe(false);
      expect(caps.structuredContent.providers).toHaveLength(2);

      const delegated = await callTool(21, "scuttle_delegate_task", {
        title: "Build MCP server",
        brief: "Implement HTTP MCP endpoints and stdio bridge",
        runtime: "worktree",
        providerId: "claude-work",
        model: "claude-sonnet-4-5",
        role: "medium",
      });
      expect(delegated.isError).toBe(false);
      const delegationId = String(delegated.structuredContent.delegationId);
      const childThreadId = String(delegated.structuredContent.childThreadId);
      expect(delegationId).toBe("del-1");
      expect(childThreadId).toBe("thread-child-1");

      const panel = await callTool(23, "scuttle_delegate_task", {
        title: "Review",
        brief: "Review it",
        role: "panel",
      });
      expect(panel.structuredContent).toMatchObject({ multiSeat: true, role: "panel" });
      const badRole = await callTool(24, "scuttle_delegate_task", {
        title: "Review",
        brief: "Review it",
        role: "huge",
      });
      expect(badRole.isError).toBe(true);
      expect(JSON.stringify(badRole)).toContain("Allowed values: medium, high, ultra");

      const status = await callTool(22, "scuttle_task_status", { delegationId });
      expect(status.isError).toBe(false);
      expect(status.structuredContent.telemetry).toEqual({
        scope: "latestRun",
        tokensPerSecond: 190.5,
        durationMs: 4200,
        costUsd: 0.042,
        inputTokens: 1500,
        outputTokens: 800,
        cacheReadTokens: 300,
        firstTokenMs: 200,
        runCount: 1,
        totalCostUsd: 0.042,
      });

      const recorded = await callTool(23, "scuttle_perf_record", {
        delegationId,
        category: "backend",
        score: 9.5,
        outcome: "pass",
        rework: "none",
        notes: "Clean first-pass implementation",
      });
      expect(recorded.isError).toBe(false);
      expect(recorded.structuredContent.tokensPerSecond).toBe(190.5);
      expect(recorded.structuredContent.durationMs).toBe(4200);
      expect(recorded.structuredContent.costUsd).toBe(0.042);

      const queried = await callTool(24, "scuttle_perf_query", { category: "backend" });
      expect(queried.isError).toBe(false);
      const QueryOutSchema = Schema.Struct({
        byCategory: Schema.Array(
          Schema.Struct({ avgScore: Schema.Number, avgTokensPerSecond: Schema.Number }),
        ),
        summaryLines: Schema.Array(Schema.String),
      });
      const qData = Schema.decodeUnknownSync(QueryOutSchema)(queried.structuredContent);
      expect(qData.byCategory[0]?.avgScore).toBe(9.5);
      expect(qData.byCategory[0]?.avgTokensPerSecond).toBe(190.5);
      expect(qData.summaryLines[0]).toContain("claude-sonnet-4-5");

      const canceled = await callTool(25, "scuttle_task_cancel", {
        delegationId,
        reason: "No longer needed",
      });
      expect(canceled.structuredContent.status).toBe("canceled");

      const threads = await callTool(26, "scuttle_thread_list", {});
      expect(threads.structuredContent.projectId).toBe("proj-1");

      const threadRead = await callTool(27, "scuttle_thread_read", { threadId: childThreadId });
      expect(threadRead.structuredContent.threadId).toBe(childThreadId);
    }));

  it("returns a list as text without structuredContent, which MCP allows only for objects", () =>
    withHarness(async ({ rpc }) => {
      const params = { name: "scuttle_design_list_files", arguments: {} };
      const { envelope } = await rpc({ jsonrpc: "2.0", id: 30, method: "tools/call", params });
      expect(envelope?.result).toEqual({
        content: [{ type: "text", text: '[{"id":"a"}]' }],
        isError: false,
      });
    }));

  it("bridges stdio JSON-RPC over HTTP with session tracking and EOF DELETE", () =>
    withHarness(async ({ handler, issued }) => {
      const seenMethods: Array<string> = [];
      const seenSessionIds: Array<string | null> = [];
      const outputLines: Array<string> = [];
      const lines = [
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })}\n`,
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
        `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`,
      ];

      async function* inputStream() {
        for (const chunk of lines) yield chunk;
      }

      await runStdioBridge({
        endpoint: "http://scuttle.local/mcp",
        authorization: issued.authorizationHeader,
        input: inputStream(),
        output: { write: (chunk: string) => outputLines.push(chunk) },
        fetchImpl: async (url, init) => {
          const req = new Request(url, init);
          seenMethods.push(req.method);
          seenSessionIds.push(req.headers.get("mcp-session-id"));
          return handler(req);
        },
      });

      expect(seenMethods).toEqual(["POST", "POST", "POST", "DELETE"]);
      expect(seenSessionIds[0]).toBeNull();
      expect(seenSessionIds[1]).toBeTruthy();
      expect(seenSessionIds[2]).toBe(seenSessionIds[1]);
      expect(seenSessionIds[3]).toBe(seenSessionIds[1]);
      expect(outputLines).toHaveLength(2);
      expect(decodeRpc(JSON.parse(outputLines[0] ?? "{}")).result).toEqual({
        protocolVersion: "2025-03-26",
        serverInfo: { name: "scuttle", version: "1.0.0" },
        capabilities: { tools: {} },
      });
      expect(decodeRpc(JSON.parse(outputLines[1] ?? "{}")).result).toEqual({});
    }));
});
