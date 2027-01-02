import { CAPTAIN_STATUS_TOOL } from "../mcp/captainMcpTools.ts";
import { SCUTTLE_MCP_TOOLS } from "../mcp/mcpToolDefs.ts";
import { QUESTION_TOOL_NAMES, TOOL_CALL_NAME, TOOL_SEARCH_NAME } from "../mcp/sessionTools.ts";
import { SEND_TO_USER_TOOL } from "../mcp/speechMcpTools.ts";
import { asString, isObject } from "./guards.ts";

const SCUTTLE_TOOL_PREFIX = "mcp__scuttle__";

const ASK_MODE_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  "scuttle_capabilities",
  "scuttle_delegate_task",
  "scuttle_task_status",
  "scuttle_task_cancel",
  "scuttle_task_steer",
  "scuttle_task_message",
  "scuttle_task_answer",
  ...QUESTION_TOOL_NAMES,
  "scuttle_peer_message",
  "scuttle_findings",
  "scuttle_team_list",
  "scuttle_thread_list",
  "scuttle_thread_read",
  "scuttle_thread_search",
  "scuttle_memory_list",
  "scuttle_memory_save",
  "scuttle_memory_delete",
  "scuttle_scratchpad_read",
  "scuttle_scratchpad_write",
  "scuttle_issue_create",
  "scuttle_issue_list",
  "scuttle_issue_update",
  "scuttle_viz_render",
  "scuttle_viz_update",
  "scuttle_perf_record",
  "scuttle_perf_query",
  "scuttle_send_image",
  SEND_TO_USER_TOOL,
  CAPTAIN_STATUS_TOOL,
  "scuttle_worktree_list",
  "scuttle_worktree_status",
  "scuttle_pr_read",
  "scuttle_pr_ci_logs",
  "scuttle_pr_list_watches",
  "scuttle_pr_watch",
  "scuttle_pr_unwatch",
  "scuttle_pr_link",
  "scuttle_pr_unlink",
  "scuttle_pr_list_thread",
  "scuttle_pr_list",
  "scuttle_list_scheduled_tasks",
  "scuttle_preview_status",
  "scuttle_preview_snapshot",
  "scuttle_design_get_guide",
  "scuttle_design_get_basic_info",
  "scuttle_design_get_selection",
  "scuttle_design_get_tree_summary",
  "scuttle_design_get_node_info",
  "scuttle_design_get_jsx",
  "scuttle_design_get_computed_styles",
  "scuttle_design_get_screenshot",
  "scuttle_design_list_files",
  "scuttle_design_list_comments",
  TOOL_SEARCH_NAME,
]);

const scuttleToolName = (toolName: string): string | undefined =>
  toolName.startsWith(SCUTTLE_TOOL_PREFIX) ? toolName.slice(SCUTTLE_TOOL_PREFIX.length) : undefined;

/** The Scuttle tool a call runs: the one scuttle_tool_call names, or the tool itself. */
const effectiveScuttleCall = (
  toolName: string,
  input: Record<string, unknown>,
): { readonly name: string; readonly input: Record<string, unknown> } | undefined => {
  const name = scuttleToolName(toolName);
  if (name !== TOOL_CALL_NAME) return name === undefined ? undefined : { name, input };
  const inner = asString(input.name);
  return inner === undefined
    ? undefined
    : { name: inner, input: isObject(input.arguments) ? input.arguments : {} };
};

/** The tool a call really runs, looking through Scuttle's `scuttle_tool_call` wrapper. */
export const effectiveToolName = (toolName: string, input: Record<string, unknown>): string =>
  effectiveScuttleCall(toolName, input)?.name ?? toolName;

export const isAskModeAllowedScuttleTool = (
  toolName: string,
  input: Record<string, unknown>,
): boolean => {
  const call = effectiveScuttleCall(toolName, input);
  return call !== undefined && ASK_MODE_ALLOWED_TOOLS.has(call.name);
};

/** Talking to the user changes nothing, so it needs no approval even in plan mode. */
export const isScuttleSpeechTool = (toolName: string, input: Record<string, unknown>): boolean => {
  const call = effectiveScuttleCall(toolName, input);
  return (
    call !== undefined &&
    (call.name === SEND_TO_USER_TOOL ||
      call.name === CAPTAIN_STATUS_TOOL ||
      QUESTION_TOOL_NAMES.has(call.name))
  );
};

const truncate = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max - 1)}…`;

const firstLine = (text: string): string | undefined =>
  text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);

const describeWorkerModel = (input: Record<string, unknown>): string => {
  const role = asString(input.role);
  if (role) return `Role: ${role}`;

  const model = asString(input.model);
  return model ? `Model: ${model}` : "Role: same model as this thread";
};

const describeDelegation = (input: Record<string, unknown>) => {
  const title = asString(input.title)?.trim() || "untitled task";
  const runtime = asString(input.runtime) === "local" ? "local checkout" : "new worktree";
  const base = asString(input.branch);
  const head = asString(input.headBranch);
  const details = [
    describeWorkerModel(input),
    base ? `${runtime} from ${base}` : runtime,
    ...(head ? [`Branch: ${head}`] : []),
  ];
  const brief = firstLine(asString(input.brief) ?? "");
  const briefLine = brief ? [`Brief: ${truncate(brief, 200)}`] : [];

  return {
    title: `Delegate worker: ${truncate(title, 120)}`,
    description: [details.join(" · "), ...briefLine].join("\n"),
  };
};

const argumentLabel = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b(pr|id|url|sha)\b/g, (word) => word.toUpperCase())
    .replace(/^./, (letter) => letter.toUpperCase());

const argumentValue = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(argumentValue).join(", ") || "[]";
  if (isObject(value)) {
    const fields = Object.entries(value).map(
      ([key, item]) => `${argumentLabel(key)}: ${argumentValue(item)}`,
    );
    return fields.join(", ") || "{}";
  }

  return String(value).replace(/\s+/g, " ").trim() || '""';
};

export const describeScuttleToolApproval = (
  toolName: string,
  toolInput: Record<string, unknown>,
): { readonly title: string; readonly description?: string } | undefined => {
  const call = effectiveScuttleCall(toolName, toolInput);
  if (call === undefined) return undefined;
  const { name, input } = call;
  if (name === "scuttle_delegate_task") return describeDelegation(input);

  const label =
    SCUTTLE_MCP_TOOLS.find((tool) => tool.name === name)?.title ??
    name.replace(/^scuttle_/, "").replaceAll("_", " ");
  const args = Object.entries(input)
    .map(([key, value]) => `${argumentLabel(key)}: ${truncate(argumentValue(value), 200)}`)
    .join("\n");

  return {
    title: `Approve Scuttle: ${label}`,
    ...(args.length === 0 ? {} : { description: truncate(args, 1200) }),
  };
};
