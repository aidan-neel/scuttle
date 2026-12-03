import { SCUTTLE_MCP_TOOLS } from "../mcp/mcpToolDefs.ts";
import { asString } from "./guards.ts";

const SCUTTLE_TOOL_PREFIX = "mcp__scuttle__";

const ASK_MODE_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  "scuttle_capabilities",
  "scuttle_delegate_task",
  "scuttle_task_status",
  "scuttle_task_cancel",
  "scuttle_task_steer",
  "scuttle_task_message",
  "scuttle_task_answer",
  "scuttle_ask_parent",
  "scuttle_ask_user",
  "scuttle_peer_message",
  "scuttle_findings",
  "scuttle_team_list",
  "scuttle_thread_list",
  "scuttle_thread_read",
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
  "scuttle_worktree_list",
  "scuttle_worktree_status",
  "scuttle_pr_read",
  "scuttle_pr_ci_logs",
  "scuttle_pr_list_watches",
  "scuttle_pr_watch",
  "scuttle_pr_unwatch",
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
]);

const scuttleToolName = (toolName: string): string | undefined =>
  toolName.startsWith(SCUTTLE_TOOL_PREFIX) ? toolName.slice(SCUTTLE_TOOL_PREFIX.length) : undefined;

export const isAskModeAllowedScuttleTool = (toolName: string): boolean => {
  const name = scuttleToolName(toolName);
  return name !== undefined && ASK_MODE_ALLOWED_TOOLS.has(name);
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

export const describeScuttleToolApproval = (
  toolName: string,
  input: Record<string, unknown>,
): { readonly title: string; readonly description?: string } | undefined => {
  const name = scuttleToolName(toolName);
  if (name === undefined) return undefined;
  if (name === "scuttle_delegate_task") return describeDelegation(input);

  const label =
    SCUTTLE_MCP_TOOLS.find((tool) => tool.name === name)?.title ??
    name.replace(/^scuttle_/, "").replaceAll("_", " ");
  const args = JSON.stringify(input);

  return {
    title: `Approve Scuttle: ${label}`,
    ...(args === "{}" ? {} : { description: truncate(args, 400) }),
  };
};
