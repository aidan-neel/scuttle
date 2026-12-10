import * as Schema from "effect/Schema";

const RpcBody = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Union([Schema.String, Schema.Number, Schema.Null]),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String })),
});
const ToolList = Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) });
const ToolResult = Schema.Struct({
  content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
  structuredContent: Schema.Record(Schema.String, Schema.Unknown),
  isError: Schema.Boolean,
});

export const decodeRpcBody = Schema.decodeUnknownSync(RpcBody);
export const decodeToolList = Schema.decodeUnknownSync(ToolList);
const decodeToolResult = Schema.decodeUnknownSync(ToolResult);

type Handler = (req: Request) => Promise<Response>;

export const rpcRequest = (
  method: string,
  params: unknown,
  headers: Record<string, string>,
): Request =>
  new Request("http://127.0.0.1/mcp/bots", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

/** Calls one tool with the token and returns its structured result and error flag. */
export const callBotsTool = async (
  handler: Handler,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const res = await handler(
    rpcRequest("tools/call", { name, arguments: args }, { authorization: `Bearer ${token}` }),
  );
  const body = decodeRpcBody(await res.json());
  if (body.error !== undefined) throw new Error(body.error.message);
  const result = decodeToolResult(body.result);
  return { isError: result.isError, data: result.structuredContent };
};
