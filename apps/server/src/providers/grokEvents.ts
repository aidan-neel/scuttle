import { omitUndefined } from "@scuttle/shared/object";
import { handleAcpPermission } from "./acpAdapter.ts";
import { asString, isObject } from "./guards.ts";
import { approvalDisposition } from "./runtimePolicy.ts";
import {
  describeScuttleToolApproval,
  isAskModeAllowedScuttleTool,
  isScuttleSpeechTool,
} from "./scuttleToolApproval.ts";
import type { ApprovalDecision, HarnessTurnInput } from "./types.ts";

const PLAN_PREVIEW_CHARS = 1600;

/** Grok runs every MCP tool through `use_tool`, naming the real one `<server>__<tool>`. */
const mcpCall = (rawInput: unknown) => {
  const name = isObject(rawInput) ? asString(rawInput.tool_name) : undefined;
  if (!isObject(rawInput) || !name) return undefined;
  return {
    name: `mcp__${name}`,
    input: isObject(rawInput.tool_input) ? rawInput.tool_input : {},
  };
};

const mcpOutput = (rawOutput: unknown) => {
  const output = isObject(rawOutput) && rawOutput.type === "MCP" ? rawOutput.output : undefined;
  const text = isObject(output) ? asString(output.OkayOutput) : undefined;
  return text && [{ type: "content", content: { type: "text", text } }];
};

const toolKind = (update: Record<string, unknown>) => {
  const tool = isObject(update._meta) ? update._meta["x.ai/tool"] : undefined;
  return isObject(tool) ? tool.kind : undefined;
};

/** Rewrites Grok's tool frames into the standard ACP fields the shared handler reads. */
export const normalizeGrokUpdate = (update: Record<string, unknown>) => {
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
    return update;
  const call = mcpCall(update.rawInput);
  const tool = call
    ? { kind: call.name, rawInput: call.input, title: undefined }
    : { kind: update.kind ?? toolKind(update) };
  return { ...update, ...tool, content: update.content ?? mcpOutput(update.rawOutput) };
};

const approvePermission = (input: HarnessTurnInput, id: string | number, params: unknown) => {
  const planning = input.interactionMode === "plan";
  const toolCall = isObject(params) && isObject(params.toolCall) ? params.toolCall : {};
  const call = mcpCall(toolCall.rawInput);
  const allow =
    call !== undefined &&
    (isScuttleSpeechTool(call.name, call.input) ||
      (!planning && isAskModeAllowedScuttleTool(call.name, call.input)));

  return handleAcpPermission(
    planning ? { ...input, runtimeMode: "approval-required" } : input,
    id,
    params,
    { allow, ...(call && describeScuttleToolApproval(call.name, call.input)) },
  );
};

const approvePlan = async (input: HarnessTurnInput, id: string | number, params: unknown) => {
  if (
    input.interactionMode !== "plan" &&
    approvalDisposition(input.runtimeMode, "other", "scuttle") === "allow"
  )
    return { outcome: "approved" };

  const plan = isObject(params) ? asString(params.planContent)?.trim() : undefined;
  const description =
    plan && plan.length > PLAN_PREVIEW_CHARS ? `${plan.slice(0, PLAN_PREVIEW_CHARS - 1)}…` : plan;
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    input.emit({
      kind: "approval.requested",
      requestId: String(id),
      approvalKind: "permission",
      title: "Approve plan",
      ...omitUndefined({ description: description || undefined }),
      options: [
        { id: "allow", label: "Allow" },
        { id: "deny", label: "Deny" },
      ],
      resolve,
    });
  });
  return { outcome: decision.optionId === "allow" ? "approved" : "cancelled" };
};

export const handleGrokRequest = async (
  input: HarnessTurnInput,
  request: { readonly id: string | number; readonly method: string; readonly params: unknown },
): Promise<unknown> => {
  if (request.method === "session/request_permission")
    return approvePermission(input, request.id, request.params);
  if (request.method === "_x.ai/exit_plan_mode")
    return approvePlan(input, request.id, request.params);
  throw new Error(`Method not handled: ${request.method}`);
};
