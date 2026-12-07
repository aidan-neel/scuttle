import { omitUndefined } from "@scuttle/shared/object";
import * as Crypto from "node:crypto";
import {
  ModelPerfQueryInput,
  type ModelPerfRun,
  type ModelPerformanceSummary,
  RateModelRunInput,
  ScuttleVizSpec,
  type UserInputAnswers,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { errorMessage, isObject } from "../providers/guards.ts";
import type { McpSessionContext, McpSessionRegistry } from "./McpSessionRegistry.ts";
import {
  decodeDelegateTaskArgs,
  type DelegateSeatsMcpInput,
  type DelegateTaskMcpInput,
  wantsSeats,
} from "./delegateTaskArgs.ts";
import type {
  DelegateSeatsMcpResult,
  DelegateTaskMcpResult,
  TaskStatusMcpResult,
} from "./delegationMcpTypes.ts";
import { SCUTTLE_MCP_TOOLS } from "./mcpToolDefs.ts";
import {
  listSessionTools,
  searchTools,
  TOOL_CALL_NAME,
  TOOL_SEARCH_NAME,
  ToolCallArgs,
} from "./sessionTools.ts";

type MaybePromise<T> = Promise<T> | T;

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const PosInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));

const CapabilitiesArgsSchema = Schema.Struct({
  category: Schema.optionalKey(Schema.String),
  providerId: Schema.optionalKey(NonEmpty),
  modelQuery: Schema.optionalKey(Schema.String),
  includeUnavailable: Schema.optionalKey(Schema.Boolean),
});
const TaskStatusArgsSchema = Schema.Struct({
  delegationId: Schema.optionalKey(NonEmpty),
  childThreadId: Schema.optionalKey(NonEmpty),
});
const TaskCancelArgsSchema = Schema.Struct({
  delegationId: NonEmpty,
  reason: Schema.optionalKey(Schema.String),
});
const ThreadListArgsSchema = Schema.Struct({
  projectId: Schema.optionalKey(NonEmpty),
  allProjects: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(PosInt),
});
const ThreadReadArgsSchema = Schema.Struct({
  threadId: NonEmpty,
  turnLimit: Schema.optionalKey(PosInt),
  compact: Schema.optionalKey(Schema.Boolean),
  includeActivities: Schema.optionalKey(Schema.Literals(["none", "summary"])),
});
const AskUserQuestionArgsSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  header: Schema.optionalKey(Schema.String),
  question: NonEmpty,
  options: Schema.Array(
    Schema.Struct({
      label: NonEmpty,
      description: Schema.optionalKey(Schema.String),
    }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(6)),
  multiSelect: Schema.optionalKey(Schema.Boolean),
  allowCustom: Schema.optionalKey(Schema.Boolean),
});
const AskUserArgsSchema = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  questions: Schema.Array(AskUserQuestionArgsSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(4),
  ),
});

interface RenderVizResult {
  readonly vizId: string;
  readonly title: string;
  readonly mode: ScuttleVizSpec["mode"];
  readonly threadId: string;
  readonly createdAt?: string | undefined;
}
interface UpdateVizInput {
  readonly vizId: string;
  readonly title?: string | undefined;
  readonly spec?: ScuttleVizSpec | undefined;
}
interface UpdateVizResult {
  readonly vizId: string;
  readonly title: string;
  readonly updatedAt?: string | undefined;
}
interface CapabilitiesResult {
  readonly providers: ReadonlyArray<unknown>;
  readonly unavailableProviders?: ReadonlyArray<unknown> | undefined;
  readonly performanceHighlights?: ReadonlyArray<string> | undefined;
}
type TaskStatusQueryInput = typeof TaskStatusArgsSchema.Type;
type CancelTaskMcpInput = typeof TaskCancelArgsSchema.Type;
type ListThreadsMcpInput = typeof ThreadListArgsSchema.Type;
type ReadThreadMcpInput = typeof ThreadReadArgsSchema.Type;
type AskUserMcpInput = typeof AskUserArgsSchema.Type;
interface AskUserMcpResult {
  readonly answered: boolean;
  readonly dismissed: boolean;
  readonly answers: UserInputAnswers;
}

export interface ScuttleMcpDeps {
  readonly renderViz: (
    session: McpSessionContext,
    spec: ScuttleVizSpec,
  ) => MaybePromise<RenderVizResult>;
  readonly updateViz: (
    session: McpSessionContext,
    input: UpdateVizInput,
  ) => MaybePromise<UpdateVizResult>;
  readonly recordPerf: (
    session: McpSessionContext,
    input: RateModelRunInput,
  ) => MaybePromise<ModelPerfRun>;
  readonly queryPerf: (
    session: McpSessionContext,
    input: ModelPerfQueryInput,
  ) => MaybePromise<ModelPerformanceSummary>;
  readonly isPerfTrackingEnabled?: () => boolean;
  readonly getCapabilities: (
    session: McpSessionContext,
    input: typeof CapabilitiesArgsSchema.Type,
  ) => MaybePromise<CapabilitiesResult>;
  readonly delegateTask: (
    session: McpSessionContext,
    input: DelegateTaskMcpInput,
  ) => MaybePromise<DelegateTaskMcpResult>;
  readonly delegateSeats: (
    session: McpSessionContext,
    input: DelegateSeatsMcpInput,
  ) => MaybePromise<DelegateSeatsMcpResult>;
  readonly getTaskStatus: (
    session: McpSessionContext,
    input: TaskStatusQueryInput,
  ) => MaybePromise<TaskStatusMcpResult>;
  readonly cancelTask: (
    session: McpSessionContext,
    input: CancelTaskMcpInput,
  ) => MaybePromise<{ readonly delegationId: string; readonly status: string }>;
  readonly listThreads: (
    session: McpSessionContext,
    input: ListThreadsMcpInput,
  ) => MaybePromise<unknown>;
  readonly readThread: (
    session: McpSessionContext,
    input: ReadThreadMcpInput,
  ) => MaybePromise<unknown>;
  readonly askUser: (
    session: McpSessionContext,
    input: AskUserMcpInput,
  ) => MaybePromise<AskUserMcpResult>;
  readonly dispatchExtension?: (
    name: string,
    args: Record<string, unknown>,
    session: McpSessionContext,
  ) => Promise<{ readonly handled: true; readonly result: unknown } | { readonly handled: false }>;
}

interface ScuttleMcpServerOptions {
  readonly registry: McpSessionRegistry;
  readonly deps: ScuttleMcpDeps;
}

const JsonRpcRequestSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
  method: NonEmpty,
  params: Schema.optionalKey(Schema.Unknown),
});
const UpdateVizArgsSchema = Schema.Struct({
  vizId: NonEmpty,
  title: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  spec: Schema.optionalKey(Schema.Unknown),
});

const decodeVizSpecWithHint = (raw: unknown): ScuttleVizSpec => {
  try {
    return Schema.decodeUnknownSync(ScuttleVizSpec)(raw);
  } catch (error) {
    throw new Error(
      `Invalid ScuttleVizSpec: ${errorMessage(error)}. Use mode: "structured" with title and blocks/tabs (using semantic tones: neutral, primary, success, warning, danger), or mode: "sandbox" with title and html.`,
    );
  }
};

const jsonRpcSuccess = (
  id: string | number | null,
  result: unknown,
  headers?: Record<string, string>,
): Response =>
  Response.json({ jsonrpc: "2.0", id, result }, { status: 200, ...omitUndefined({ headers }) });

const jsonRpcError = (
  id: string | number | null,
  code: number,
  message: string,
  status: number,
  headers?: Record<string, string>,
): Response =>
  Response.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, ...omitUndefined({ headers }) },
  );

const rawRequestId = (body: unknown): string | number | null =>
  isObject(body) && (typeof body.id === "string" || typeof body.id === "number" || body.id === null)
    ? body.id
    : null;

const toToolResult = (payload: unknown, isError = false): Record<string, unknown> => {
  if (!isError && isObject(payload)) {
    const imgBase64 =
      typeof payload.base64 === "string"
        ? payload.base64
        : typeof payload.screenshotBase64 === "string"
          ? payload.screenshotBase64
          : null;
    if (imgBase64 && imgBase64.length > 0) {
      const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "image/png";
      const summary: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(payload)) {
        if (key !== "base64" && key !== "dataUrl" && key !== "screenshotBase64")
          summary[key] = value;
      }
      return {
        content: [
          { type: "image", data: imgBase64, mimeType },
          { type: "text", text: JSON.stringify(summary) },
        ],
        structuredContent: summary,
        isError: false,
      };
    }
  }
  const structured =
    typeof payload === "string" ? { error: payload } : isObject(payload) ? payload : null;
  return {
    content: [
      { type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload) },
    ],
    ...(structured ? { structuredContent: structured } : {}),
    isError,
  };
};

const PERF_MCP_TOOL_NAMES = new Set(["scuttle_perf_record", "scuttle_perf_query"]);

class UnknownToolError extends Error {
  constructor(toolName: string) {
    super(`Unknown MCP tool: ${toolName}`);
  }
}

const listedTools = (deps: ScuttleMcpDeps) =>
  deps.isPerfTrackingEnabled?.() === false
    ? SCUTTLE_MCP_TOOLS.filter((tool) => !PERF_MCP_TOOL_NAMES.has(tool.name))
    : SCUTTLE_MCP_TOOLS;

const assertPerfTrackingEnabled = (deps: ScuttleMcpDeps): void => {
  if (deps.isPerfTrackingEnabled?.() === false) {
    throw new Error("Performance tracking is disabled in Scuttle settings.");
  }
};

const dispatchToolCall = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: ScuttleMcpDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_viz_render": {
      const rawSpec = "spec" in args && args.spec !== undefined ? args.spec : args;
      return await deps.renderViz(session, decodeVizSpecWithHint(rawSpec));
    }
    case "scuttle_viz_update": {
      const parsed = Schema.decodeUnknownSync(UpdateVizArgsSchema)(args);
      if (parsed.title === undefined && parsed.spec === undefined) {
        throw new Error("scuttle_viz_update requires at least one of 'title' or 'spec'.");
      }
      const spec = parsed.spec !== undefined ? decodeVizSpecWithHint(parsed.spec) : undefined;
      return await deps.updateViz(session, {
        vizId: parsed.vizId,
        ...omitUndefined({ title: parsed.title, spec }),
      });
    }
    case "scuttle_perf_record": {
      assertPerfTrackingEnabled(deps);
      const hasLookup =
        args.runId !== undefined ||
        args.turnId !== undefined ||
        args.delegationId !== undefined ||
        args.threadId !== undefined;
      const enriched: Record<string, unknown> = hasLookup
        ? args
        : {
            ...args,
            threadId: session.threadId,
            ...omitUndefined({ delegationId: session.delegationId }),
            ...(session.providerId !== undefined && args.providerId === undefined
              ? { providerId: session.providerId }
              : {}),
          };
      return await deps.recordPerf(session, Schema.decodeUnknownSync(RateModelRunInput)(enriched));
    }
    case "scuttle_perf_query":
      assertPerfTrackingEnabled(deps);
      return await deps.queryPerf(session, Schema.decodeUnknownSync(ModelPerfQueryInput)(args));
    case "scuttle_capabilities":
      return await deps.getCapabilities(
        session,
        Schema.decodeUnknownSync(CapabilitiesArgsSchema)(args),
      );
    case "scuttle_delegate_task": {
      const input = decodeDelegateTaskArgs(args);
      return wantsSeats(input)
        ? await deps.delegateSeats(session, input)
        : await deps.delegateTask(session, input);
    }
    case "scuttle_task_status": {
      const input = Schema.decodeUnknownSync(TaskStatusArgsSchema)(args);
      if (input.delegationId === undefined && input.childThreadId === undefined) {
        throw new Error("scuttle_task_status requires 'delegationId' or 'childThreadId'.");
      }
      return await deps.getTaskStatus(session, input);
    }
    case "scuttle_task_cancel":
      return await deps.cancelTask(session, Schema.decodeUnknownSync(TaskCancelArgsSchema)(args));
    case "scuttle_thread_list":
      return await deps.listThreads(session, Schema.decodeUnknownSync(ThreadListArgsSchema)(args));
    case "scuttle_thread_read":
      return await deps.readThread(session, Schema.decodeUnknownSync(ThreadReadArgsSchema)(args));
    case "scuttle_ask_user":
      return await deps.askUser(session, Schema.decodeUnknownSync(AskUserArgsSchema)(args));
    case TOOL_SEARCH_NAME:
      return searchTools(listedTools(deps), args);
    case TOOL_CALL_NAME: {
      const call = Schema.decodeUnknownSync(ToolCallArgs)(args);
      if (!listedTools(deps).some((tool) => tool.name === call.name)) {
        throw new Error(
          `Unknown Scuttle tool "${call.name}". Find the exact name with scuttle_tool_search.`,
        );
      }
      return await dispatchToolCall(call.name, call.arguments ?? {}, session, deps);
    }
    default: {
      if (deps.dispatchExtension) {
        const ext = await deps.dispatchExtension(name, args, session);
        if (ext.handled) return ext.result;
      }
      throw new UnknownToolError(name);
    }
  }
};

const callTool = async (
  requestId: string | number | null,
  params: unknown,
  session: McpSessionContext,
  deps: ScuttleMcpDeps,
  headers: Record<string, string>,
): Promise<Response> => {
  let callParams: typeof ToolCallArgs.Type;
  try {
    callParams = Schema.decodeUnknownSync(ToolCallArgs)(params ?? {});
  } catch (error) {
    const message = `Invalid tools/call params: ${errorMessage(error)}`;
    return jsonRpcError(requestId, -32602, message, 200, headers);
  }

  try {
    const result = await dispatchToolCall(
      callParams.name,
      callParams.arguments ?? {},
      session,
      deps,
    );
    return jsonRpcSuccess(requestId, toToolResult(result, false), headers);
  } catch (error) {
    if (error instanceof UnknownToolError) {
      return jsonRpcError(requestId, -32602, error.message, 200, headers);
    }
    return jsonRpcSuccess(requestId, toToolResult(errorMessage(error), true), headers);
  }
};

export const createScuttleMcpHandler = (
  options: ScuttleMcpServerOptions,
): ((req: Request) => Promise<Response>) => {
  const { registry, deps } = options;

  return async (req: Request): Promise<Response> => {
    const session = registry.verifyAuthorization(req.headers.get("authorization"));
    if (session === null) {
      return jsonRpcError(null, -32001, "Unauthorized: missing or invalid Bearer token.", 401);
    }

    const method = req.method.toUpperCase();
    const mcpSessionId = req.headers.get("mcp-session-id") ?? Crypto.randomUUID();
    const responseHeaders = { "mcp-session-id": mcpSessionId };

    if (method === "DELETE") {
      return new Response(null, { status: 204, headers: responseHeaders });
    }
    if (method !== "POST") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { allow: "POST, DELETE", ...responseHeaders },
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonRpcError(null, -32700, "Parse error: invalid JSON payload.", 400, responseHeaders);
    }

    let rpcRequest: typeof JsonRpcRequestSchema.Type;
    try {
      rpcRequest = Schema.decodeUnknownSync(JsonRpcRequestSchema)(rawBody);
    } catch (error) {
      const message = `Invalid Request: ${errorMessage(error)}`;
      return jsonRpcError(rawRequestId(rawBody), -32600, message, 400, responseHeaders);
    }

    if (rpcRequest.id === undefined || rpcRequest.method === "notifications/initialized") {
      return new Response(null, { status: 202, headers: responseHeaders });
    }

    const requestId = rpcRequest.id;
    switch (rpcRequest.method) {
      case "initialize":
        return jsonRpcSuccess(
          requestId,
          {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "scuttle", version: "1.0.0" },
            capabilities: { tools: {} },
          },
          responseHeaders,
        );
      case "ping":
        return jsonRpcSuccess(requestId, {}, responseHeaders);
      case "tools/list": {
        const tools = listSessionTools(listedTools(deps), session);
        return jsonRpcSuccess(requestId, { tools }, responseHeaders);
      }
      case "tools/call":
        return await callTool(requestId, rpcRequest.params, session, deps, responseHeaders);
      default:
        return jsonRpcError(
          requestId,
          -32601,
          `Method not found: ${rpcRequest.method}`,
          200,
          responseHeaders,
        );
    }
  };
};
