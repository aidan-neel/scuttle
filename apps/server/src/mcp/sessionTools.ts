import * as Schema from "effect/Schema";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

export const TOOL_SEARCH_NAME = "scuttle_tool_search";
export const TOOL_CALL_NAME = "scuttle_tool_call";

const DEFAULT_SEARCH_LIMIT = 5;
const MAX_SEARCH_LIMIT = 20;

const DISCOVERY_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: TOOL_SEARCH_NAME,
    title: "Find Scuttle tools",
    description:
      'Find unlisted Scuttle tools and their input schemas: persistent agents (scuttle_agent_list, scuttle_agent_read, scuttle_agent_message), thread and chat history (scuttle_thread_list, scuttle_thread_read, scuttle_thread_search), design canvas (scuttle_design_*), browser preview (scuttle_preview_*), dev servers (scuttle_dev_server_*), pull request watching (scuttle_pr_*), schedules, projects (scuttle_project_list, scuttle_project_create), worktrees, moving this thread to another machine (scuttle_thread_handoff), issues, memories, scratchpad, global agent context (scuttle_global_context_read, scuttle_global_context_write), threads, delegation follow-ups, visualizations, model stack settings, model performance, secret requests, MCP server setup, HTML preview, and iOS/Android device control (scuttle_device_*). Query by keywords or "select:<name>,<name>", then run one with scuttle_tool_call.',
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        limit: { type: "integer", minimum: 1, maximum: MAX_SEARCH_LIMIT },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: TOOL_CALL_NAME,
    title: "Call a Scuttle tool",
    description:
      "Run any Scuttle tool by exact name, including unlisted ones. Get its input schema from scuttle_tool_search first.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1 },
        arguments: { type: "object", additionalProperties: true },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
];

const PLAIN_TOOL_NAMES: ReadonlySet<string> = new Set(["scuttle_ask_user", "scuttle_send_image"]);

const LEAD_TOOL_NAMES: ReadonlySet<string> = new Set([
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
]);

/** The tools that block on an answer: from the user, or for a delegated worker from its parent. */
export const QUESTION_TOOL_NAMES: ReadonlySet<string> = new Set([
  "scuttle_ask_user",
  "scuttle_ask_parent",
]);

// Few workers delegate, so they find the delegation tools with scuttle_tool_search when they do.
const WORKER_TOOL_NAMES: ReadonlySet<string> = new Set(["scuttle_ask_parent"]);

const ORCHESTRATOR_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...LEAD_TOOL_NAMES,
  "scuttle_agent_list",
  "scuttle_agent_read",
  "scuttle_agent_message",
  "scuttle_project_list",
]);

type SessionKind = "orchestrator" | "plain" | "lead" | "worker";

export const sessionKind = (
  session: Pick<McpSessionContext, "agentId" | "delegationId" | "agentKind">,
): SessionKind => {
  if (session.delegationId !== undefined) return "worker";
  if (session.agentKind === "orchestrator") return "orchestrator";
  return session.agentKind === "lead" ? "lead" : "plain";
};

const toolNamesFor = (kind: SessionKind): ReadonlySet<string> => {
  if (kind === "worker") return WORKER_TOOL_NAMES;
  if (kind === "orchestrator") return ORCHESTRATOR_TOOL_NAMES;
  return kind === "lead" ? LEAD_TOOL_NAMES : PLAIN_TOOL_NAMES;
};

export const sessionToolNames = (
  session: Pick<McpSessionContext, "agentId" | "delegationId" | "agentKind">,
): ReadonlySet<string> => toolNamesFor(sessionKind(session));

export const listsQuestionTool = (
  session: Pick<McpSessionContext, "agentId" | "delegationId" | "agentKind">,
): boolean => [...sessionToolNames(session)].some((name) => QUESTION_TOOL_NAMES.has(name));

/**
 * The tools a session loads up front. Every other catalog tool stays callable by name and through
 * scuttle_tool_call, so harnesses that send every listed schema with each request stay lean.
 * Claude Code defers listed MCP tools unless `anthropic/alwaysLoad` opts them out.
 * Sorted by name so the list, and the provider's cached prompt prefix, is the same on every turn.
 */
export interface ListedMcpTool extends McpToolDefinition {
  readonly _meta: { readonly "anthropic/alwaysLoad": true };
}

const listedToolCache = new WeakMap<
  ReadonlyArray<McpToolDefinition>,
  Map<SessionKind, ReadonlyArray<ListedMcpTool>>
>();

export const listSessionTools = (
  catalog: ReadonlyArray<McpToolDefinition>,
  session: Pick<McpSessionContext, "agentId" | "delegationId" | "agentKind">,
): ReadonlyArray<ListedMcpTool> => {
  const kind = sessionKind(session);
  let byKind = listedToolCache.get(catalog);
  if (byKind === undefined) {
    byKind = new Map();
    listedToolCache.set(catalog, byKind);
  }
  const cached = byKind.get(kind);
  if (cached !== undefined) return cached;

  const names = toolNamesFor(kind);
  const listed = [...catalog.filter((tool) => names.has(tool.name)), ...DISCOVERY_TOOLS]
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((tool): ListedMcpTool => ({ ...tool, _meta: { "anthropic/alwaysLoad": true } }));
  byKind.set(kind, listed);
  return listed;
};

const ToolSearchArgs = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  limit: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SEARCH_LIMIT),
    ),
  ),
});

export const ToolCallArgs = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)),
  arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

export const decodeToolCallArgs = Schema.decodeUnknownSync(ToolCallArgs);

export type ToolCall = typeof ToolCallArgs.Type;

const decodeToolSearchArgs = Schema.decodeUnknownSync(ToolSearchArgs);

const SELECT_PREFIX = "select:";

const scoreTool = (tool: McpToolDefinition, terms: ReadonlyArray<string>): number => {
  const name = tool.name.toLowerCase().replaceAll("_", " ");
  const title = tool.title.toLowerCase();
  const description = tool.description.toLowerCase();

  return terms.reduce(
    (score, term) =>
      score +
      (name.includes(term) ? 3 : 0) +
      (title.includes(term) ? 2 : 0) +
      (description.includes(term) ? 1 : 0),
    0,
  );
};

/** Catalog tools matching a keyword query or a `select:` list, best match first. */
export const searchTools = (catalog: ReadonlyArray<McpToolDefinition>, rawArgs: unknown) => {
  const args = decodeToolSearchArgs(rawArgs);
  const query = args.query.trim();
  const limit = args.limit ?? DEFAULT_SEARCH_LIMIT;

  if (query.toLowerCase().startsWith(SELECT_PREFIX)) {
    const wanted = query
      .slice(SELECT_PREFIX.length)
      .split(",")
      .map((name) => name.trim());
    const tools = wanted.flatMap((name) => catalog.filter((tool) => tool.name === name));
    return { tools: tools.slice(0, MAX_SEARCH_LIMIT), total: tools.length };
  }

  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 0 && term !== "scuttle");
  const ranked = catalog
    .map((tool, index) => ({ tool, index, score: scoreTool(tool, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  return { tools: ranked.slice(0, limit).map((entry) => entry.tool), total: ranked.length };
};
