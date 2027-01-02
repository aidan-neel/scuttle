import { describe, expect, it } from "bun:test";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOL_NAMES, SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import {
  isAskModeAllowedScuttleTool,
  describeScuttleToolApproval,
} from "../../src/providers/scuttleToolApproval.ts";
import { withHarness } from "../support/scuttleMcpHarness.ts";

const ListedTools = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      _meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
});
const SearchResult = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      inputSchema: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
});

const ToolCallResult = Schema.Struct({
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(Schema.Unknown),
});

const FULL_CATALOG_BYTES = JSON.stringify(SCUTTLE_MCP_TOOLS).length;

describe("session-scoped Scuttle MCP tools", () => {
  it("lists a lean tool set for each kind of session instead of the whole catalog", () =>
    withHarness(async ({ handler, registry }) => {
      const list = async (claims: {
        readonly agentId?: string;
        readonly agentKind?: "lead";
        readonly delegationId?: string;
      }) => {
        const issued = registry.issueToken({ threadId: "t-1", projectId: "proj-1", ...claims });
        const res = await handler(
          new Request("http://scuttle.local/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: issued.authorizationHeader,
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          }),
        );
        const body: unknown = await res.json();
        const result = Schema.decodeUnknownSync(Schema.Struct({ result: ListedTools }))(body);
        return {
          names: result.result.tools.map((tool) => tool.name),
          bytes: JSON.stringify(result.result.tools).length,
          preloaded: result.result.tools.every((tool) => tool._meta !== undefined),
        };
      };

      const plain = await list({});
      expect([...plain.names].sort()).toEqual(
        [
          "scuttle_ask_user",
          "scuttle_send_image",
          "scuttle_tool_search",
          "scuttle_tool_call",
        ].sort(),
      );

      expect((await list({ agentId: "agent-1" })).names).toEqual(plain.names);
      const lead = await list({ agentId: "agent-1", agentKind: "lead" });
      expect([...lead.names].sort()).toEqual(
        [
          "scuttle_ask_user",
          "scuttle_captain_status",
          "scuttle_delegate_task",
          "scuttle_environment_links",
          "scuttle_task_status",
          "scuttle_task_answer",
          "scuttle_memory_save",
          "scuttle_send_image",
          "scuttle_send_to_user",
          "scuttle_preview_open",
          "scuttle_preview_snapshot",
          "scuttle_tool_search",
          "scuttle_tool_call",
        ].sort(),
      );

      const worker = await list({ agentId: "agent-1", delegationId: "d-1" });
      expect([...worker.names].sort()).toEqual(
        ["scuttle_ask_parent", "scuttle_tool_search", "scuttle_tool_call"].sort(),
      );

      for (const session of [plain, lead, worker]) {
        expect(session.preloaded).toBe(true);
        expect(session.bytes).toBeLessThan(FULL_CATALOG_BYTES / 5);
      }
      expect(plain.bytes).toBeLessThan(6_000);
      expect(FULL_CATALOG_BYTES).toBeGreaterThan(70_000);
    }));

  it("drops captain status from the same session's list and search after demotion", async () => {
    let active = true;
    await withHarness(
      async ({ registry, rpc }) => {
        const { authorizationHeader } = registry.issueToken({
          threadId: "lead",
          projectId: "project",
          agentKind: "lead",
        });
        const status = "scuttle_captain_status";
        const check = async () => {
          const call = async (method: string, params?: unknown) =>
            (await rpc({ jsonrpc: "2.0", id: 1, method, params }, authorizationHeader)).envelope
              ?.result;
          const listed = Schema.decodeUnknownSync(ListedTools)(await call("tools/list"));
          const result = Schema.decodeUnknownSync(ToolCallResult)(
            await call("tools/call", {
              name: "scuttle_tool_search",
              arguments: { query: "select:" + status },
            }),
          );
          const found = Schema.decodeUnknownSync(SearchResult)(result.structuredContent);
          for (const { tools } of [listed, found])
            expect(tools.some((tool) => tool.name === status)).toBe(active);
        };
        await check();
        active = false;
        await check();
      },
      () => ({ isCaptain: () => active }),
    );
  });

  it("lists byte-identical, name-sorted tools on every call and every turn of a session", () =>
    withHarness(async ({ handler, registry }) => {
      const listRaw = async (
        threadId: string,
        claims: { readonly agentId?: string; readonly agentKind?: "lead" },
      ) => {
        const issued = registry.issueToken({ threadId, projectId: "proj-1", ...claims });
        const res = await handler(
          new Request("http://scuttle.local/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: issued.authorizationHeader,
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          }),
        );
        const body: unknown = await res.json();
        const result = Schema.decodeUnknownSync(Schema.Struct({ result: ListedTools }))(body);
        return { json: JSON.stringify(result.result.tools), tools: result.result.tools };
      };

      for (const claims of [{}, { agentId: "agent-1", agentKind: "lead" }] as const) {
        const turn1 = await listRaw("thread-a", claims);
        const turn1Again = await listRaw("thread-a", claims);
        const turn2 = await listRaw("thread-a", claims);
        const otherThread = await listRaw("thread-b", claims);
        expect(turn1Again.json).toBe(turn1.json);
        expect(turn2.json).toBe(turn1.json);
        expect(otherThread.json).toBe(turn1.json);
        const names = turn1.tools.map((tool) => tool.name);
        expect(names).toEqual([...names].sort());
        expect(turn1.json).not.toContain("thread-a");
        expect(turn1.json).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      }
    }));

  it("finds unlisted tools with their input schemas", () =>
    withHarness(async ({ callTool }) => {
      const design = await callTool(1, "scuttle_tool_search", { query: "design screenshot" });
      expect(design.isError).toBe(false);
      const found = Schema.decodeUnknownSync(SearchResult)(design.structuredContent).tools;
      expect(found[0]?.name).toBe("scuttle_design_get_screenshot");
      expect(found[0]?.inputSchema.type).toBe("object");

      const exact = await callTool(2, "scuttle_tool_search", {
        query: "select:scuttle_thread_list,scuttle_pr_watch",
      });
      const names = Schema.decodeUnknownSync(SearchResult)(exact.structuredContent).tools.map(
        (tool) => tool.name,
      );
      expect(names).toEqual(["scuttle_thread_list", "scuttle_pr_watch"]);
    }));

  it("calls any catalog tool through scuttle_tool_call and directly by name", () =>
    withHarness(async ({ callTool }) => {
      const proxied = await callTool(1, "scuttle_tool_call", {
        name: "scuttle_thread_list",
        arguments: { allProjects: true },
      });
      expect(proxied.isError).toBe(false);
      expect(proxied.structuredContent).toMatchObject({ projectId: null });

      const direct = await callTool(2, "scuttle_thread_list", { allProjects: true });
      expect(direct.structuredContent).toEqual(proxied.structuredContent);

      const unknown = await callTool(3, "scuttle_tool_call", { name: "scuttle_nope" });
      expect(unknown.isError).toBe(true);
      expect(JSON.stringify(unknown.content)).toContain("scuttle_tool_search");
    }));

  it("searches and calls the browser tools a bot does not load up front", () =>
    withHarness(async ({ callTool, extensionCalls, rpc }) => {
      const calls = [
        { name: "scuttle_preview_scroll", arguments: { tabId: "tab-1", deltaY: 400 } },
        { name: "scuttle_preview_press_key", arguments: { tabId: "tab-1", key: "Enter" } },
        { name: "scuttle_preview_history", arguments: { tabId: "tab-1", action: "back" } },
      ];
      const names = calls.map((call) => call.name);

      const search = await callTool(1, "scuttle_tool_search", {
        query: `select:${names.join(",")}`,
      });
      const found = Schema.decodeUnknownSync(SearchResult)(search.structuredContent).tools;
      expect(found.map((tool) => tool.name)).toEqual(names);

      for (const call of calls) {
        for (const params of [{ name: "scuttle_tool_call", arguments: call }, call]) {
          const { envelope } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params });
          expect(envelope?.result).toMatchObject({ isError: false });
        }
      }
      expect(extensionCalls).toEqual(
        calls.flatMap((call) => {
          const dispatched = { name: call.name, args: call.arguments };
          return [dispatched, dispatched];
        }),
      );
    }));

  it("lets a worker find and run the delegation tools it does not load up front", () =>
    withHarness(async ({ handler, registry }) => {
      const issued = registry.issueToken({
        threadId: "t-1",
        projectId: "proj-1",
        agentId: "agent-1",
        delegationId: "d-1",
      });
      const callAsWorker = async (name: string, args: Record<string, unknown>) => {
        const res = await handler(
          new Request("http://scuttle.local/mcp", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: issued.authorizationHeader,
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: args },
            }),
          }),
        );
        const body: unknown = await res.json();
        return Schema.decodeUnknownSync(Schema.Struct({ result: ToolCallResult }))(body).result;
      };

      const search = await callAsWorker("scuttle_tool_search", { query: "delegate task" });
      const found = Schema.decodeUnknownSync(SearchResult)(search.structuredContent).tools;
      expect(found.map((tool) => tool.name)).toContain("scuttle_delegate_task");
      expect(found.map((tool) => tool.name)).toContain("scuttle_task_status");

      const started = await callAsWorker("scuttle_tool_call", {
        name: "scuttle_delegate_task",
        arguments: { title: "Scout", brief: "Look around" },
      });
      expect(started.isError).not.toBe(true);
    }));

  it("defers the secret, MCP server and HTML preview tools but keeps them searchable", () =>
    withHarness(async ({ callTool }) => {
      const names = [
        "scuttle_request_secret",
        "scuttle_mcp_servers_read",
        "scuttle_mcp_server_update",
        "scuttle_html_preview",
      ];
      const search = await callTool(1, "scuttle_tool_search", {
        query: `select:${names.join(",")}`,
      });
      const found = Schema.decodeUnknownSync(SearchResult)(search.structuredContent).tools;
      expect(found.map((tool) => tool.name)).toEqual(names);

      for (const claims of [{}, { agentId: "agent-1" }, { delegationId: "d-1" }]) {
        const preloaded = listSessionTools(SCUTTLE_MCP_TOOLS, claims).map((tool) => tool.name);
        expect(preloaded.filter((name) => names.includes(name))).toEqual([]);
      }
    }));

  it("keeps every catalog tool reachable", () => {
    expect(SCUTTLE_MCP_TOOL_NAMES).toContain("scuttle_design_get_screenshot");
    expect(SCUTTLE_MCP_TOOL_NAMES).not.toContain("scuttle_tool_call");
  });

  it("applies ask-mode and approval rules to the tool a proxy call names", () => {
    expect(isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_tool_search", {})).toBe(true);
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_tool_call", {
        name: "scuttle_thread_list",
      }),
    ).toBe(true);
    expect(
      isAskModeAllowedScuttleTool("mcp__scuttle__scuttle_tool_call", {
        name: "scuttle_pr_ci_rerun",
      }),
    ).toBe(false);
    expect(
      describeScuttleToolApproval("mcp__scuttle__scuttle_tool_call", {
        name: "scuttle_pr_ci_rerun",
        arguments: { prNumber: 12 },
      }),
    ).toEqual(describeScuttleToolApproval("mcp__scuttle__scuttle_pr_ci_rerun", { prNumber: 12 }));
  });
});
