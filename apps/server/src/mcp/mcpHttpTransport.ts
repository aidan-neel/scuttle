import * as Crypto from "node:crypto";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { errorMessage, isObject } from "../providers/guards.ts";
import { decodeToolCallArgs, type ToolCall } from "./sessionTools.ts";

type RequestId = string | number | null;

const JsonRpcRequestSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
  method: Schema.String.check(Schema.isMinLength(1)),
  params: Schema.optionalKey(Schema.Unknown),
});

const decodeJsonRpcRequest = Schema.decodeUnknownSync(JsonRpcRequestSchema);

export class UnknownToolError extends Error {
  constructor(toolName: string, hint = "") {
    super(`Unknown MCP tool: ${toolName}${hint}`);
  }
}

const jsonRpcSuccess = (id: RequestId, result: unknown, headers?: Record<string, string>) =>
  Response.json({ jsonrpc: "2.0", id, result }, { status: 200, ...omitUndefined({ headers }) });

const jsonRpcSuccessSerialized = (
  id: RequestId,
  resultJson: string,
  headers: Record<string, string>,
): Response =>
  new Response(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${resultJson}}`, {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });

export const jsonRpcError = (
  id: RequestId,
  code: number,
  message: string,
  status: number,
  headers?: Record<string, string>,
): Response =>
  Response.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, ...omitUndefined({ headers }) },
  );

const rawRequestId = (body: unknown): RequestId =>
  isObject(body) && (typeof body.id === "string" || typeof body.id === "number" || body.id === null)
    ? body.id
    : null;

const imageToolResult = (payload: Record<string, unknown>): Record<string, unknown> | null => {
  const imgBase64 =
    typeof payload.base64 === "string"
      ? payload.base64
      : typeof payload.screenshotBase64 === "string"
        ? payload.screenshotBase64
        : null;
  if (!imgBase64) return null;

  const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "image/png";
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key !== "base64" && key !== "dataUrl" && key !== "screenshotBase64") summary[key] = value;
  }

  return {
    content: [
      { type: "image", data: imgBase64, mimeType },
      { type: "text", text: JSON.stringify(summary) },
    ],
    structuredContent: summary,
    isError: false,
  };
};

const toToolResult = (payload: unknown, isError: boolean): Record<string, unknown> => {
  const image = !isError && isObject(payload) ? imageToolResult(payload) : null;
  if (image) return image;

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

export interface McpHttpServerSpec<Ctx> {
  readonly serverName: string;
  readonly instructions?: string;
  readonly authorize: (req: Request) => Ctx | Response;
  readonly listTools: (ctx: Ctx) => ReadonlyArray<unknown>;
  /** Optional pre-serialized `{"tools":[...]}` body, cached by the server per session variant. */
  readonly listToolsJson?: (ctx: Ctx) => string;
  /** Throws `UnknownToolError` for a tool it does not know; any other throw is a tool error. */
  readonly callTool: (
    name: string,
    args: Record<string, unknown>,
    ctx: Ctx,
    /** Aborts when the client gives up on the call. */
    signal: AbortSignal,
  ) => Promise<unknown>;
  /** Read-only tools can replay a previously serialized result instead of running the backend. */
  readonly toolResultCache?: {
    readonly lookup: (name: string, args: Record<string, unknown>, ctx: Ctx) => string | null;
    readonly store: (
      name: string,
      args: Record<string, unknown>,
      ctx: Ctx,
      resultJson: string,
    ) => void;
  };
}

const callTool = async <Ctx>(
  spec: McpHttpServerSpec<Ctx>,
  requestId: RequestId,
  params: unknown,
  ctx: Ctx,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> => {
  let call: ToolCall;
  try {
    call = decodeToolCallArgs(params ?? {});
  } catch (error) {
    const message = `Invalid tools/call params: ${errorMessage(error)}`;
    return jsonRpcError(requestId, -32602, message, 200, headers);
  }

  const args = call.arguments ?? {};
  const cached = spec.toolResultCache?.lookup(call.name, args, ctx) ?? null;
  if (cached !== null) return jsonRpcSuccessSerialized(requestId, cached, headers);

  try {
    const result = await spec.callTool(call.name, args, ctx, signal);
    const resultJson = JSON.stringify(toToolResult(result, false));
    spec.toolResultCache?.store(call.name, args, ctx, resultJson);
    return jsonRpcSuccessSerialized(requestId, resultJson, headers);
  } catch (error) {
    if (error instanceof UnknownToolError) {
      return jsonRpcError(requestId, -32602, error.message, 200, headers);
    }
    return jsonRpcSuccess(requestId, toToolResult(errorMessage(error), true), headers);
  }
};

/** A stateless MCP Streamable HTTP endpoint that answers every request with one JSON body. */
export const createMcpHttpHandler =
  <Ctx>(spec: McpHttpServerSpec<Ctx>) =>
  async (req: Request): Promise<Response> => {
    const ctx = spec.authorize(req);
    if (ctx instanceof Response) return ctx;

    const method = req.method.toUpperCase();
    const mcpSessionId = req.headers.get("mcp-session-id") ?? Crypto.randomUUID();
    const responseHeaders = { "mcp-session-id": mcpSessionId };

    if (method === "DELETE") return new Response(null, { status: 204, headers: responseHeaders });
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
      rpcRequest = decodeJsonRpcRequest(rawBody);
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
            serverInfo: { name: spec.serverName, version: "1.0.0" },
            capabilities: { tools: {} },
            ...omitUndefined({ instructions: spec.instructions }),
          },
          responseHeaders,
        );
      case "ping":
        return jsonRpcSuccess(requestId, {}, responseHeaders);
      case "tools/list":
        return jsonRpcSuccessSerialized(
          requestId,
          spec.listToolsJson?.(ctx) ?? JSON.stringify({ tools: spec.listTools(ctx) }),
          responseHeaders,
        );
      case "tools/call":
        return await callTool(spec, requestId, rpcRequest.params, ctx, responseHeaders, req.signal);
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
