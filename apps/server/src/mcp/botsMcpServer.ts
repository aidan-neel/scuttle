import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { BotMessaging } from "../services/botMessaging.ts";
import { isAllowedLocalOrigin } from "../httpResponse.ts";
import { createMcpHttpHandler, jsonRpcError, UnknownToolError } from "./mcpHttpTransport.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const BOT_MESSAGE_LIMIT = 16_000;
export const MAX_WAIT_SECONDS = 600;
const DEFAULT_WAIT_SECONDS = 120;
const DEFAULT_READ_COUNT = 6;
const MAX_READ_COUNT = 20;
const FROM_LIMIT = 80;

const BotRef = Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(200));
const Count = (max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(max),
  );

const ReadArgs = Schema.Struct({
  bot: BotRef,
  messages: Schema.optionalKey(Count(MAX_READ_COUNT)),
});
const MessageArgs = Schema.Struct({
  bot: BotRef,
  message: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(BOT_MESSAGE_LIMIT)),
  from: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[^\r\n[\]]*\S[^\r\n[\]]*$/),
      Schema.isMaxLength(FROM_LIMIT),
    ),
  ),
  wait: Schema.optionalKey(Schema.Boolean),
  timeoutSeconds: Schema.optionalKey(Count(MAX_WAIT_SECONDS)),
});

const botProp = {
  type: "string",
  minLength: 1,
  description: "The Bot's id, or its name (any case) from scuttle_bots_list.",
};

export const BOTS_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_bots_list",
    title: "List Scuttle Bots",
    description:
      "List the Bots in Scuttle: id, name, project, description, status (idle, running, waiting for input, or failed), primary thread id, last activity time, and how many messages wait in its queue.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_bot_read",
    title: "Read a Scuttle Bot",
    description: `Show how a Bot is doing: its status, last summary, and its latest messages (default ${DEFAULT_READ_COUNT}, at most ${MAX_READ_COUNT}), each with who sent it, the Bot's reply, and the turn status. Long text is cut with a truncation marker.`,
    inputSchema: {
      type: "object",
      properties: {
        bot: botProp,
        messages: { type: "integer", minimum: 1, maximum: MAX_READ_COUNT },
      },
      required: ["bot"],
    },
  },
  {
    name: "scuttle_bot_message",
    title: "Message a Scuttle Bot",
    description: `Send a message to a Bot. A running Bot gets it as its next turn and is never interrupted (\`delivery: queued\`); an idle Bot starts working on it (\`delivery: started\`). The message shows in the Bot's thread as coming from an outside app. Pass \`wait: true\` to get the Bot's reply when its turn ends, waiting at most \`timeoutSeconds\` (default ${DEFAULT_WAIT_SECONDS}, at most ${MAX_WAIT_SECONDS}); on timeout it returns \`status: still_running\`, and you can check back with scuttle_bot_read.`,
    inputSchema: {
      type: "object",
      properties: {
        bot: botProp,
        message: { type: "string", minLength: 1, maxLength: BOT_MESSAGE_LIMIT },
        from: {
          type: "string",
          maxLength: FROM_LIMIT,
          description: "Who is sending it, such as your app's name. Shown to the Bot.",
        },
        wait: { type: "boolean", description: "Wait for the Bot's reply. Default false." },
        timeoutSeconds: { type: "integer", minimum: 1, maximum: MAX_WAIT_SECONDS },
      },
      required: ["bot", "message"],
    },
  },
];

const INSTRUCTIONS =
  "Scuttle Bots are long-running coding agents, one per project. Call scuttle_bots_list to find a Bot, scuttle_bot_read to see what it is doing, and scuttle_bot_message to send it work or a question.";

const withToolName =
  <A>(tool: string, decodeArgs: (args: unknown) => A) =>
  (args: unknown): A => {
    try {
      return decodeArgs(args);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid ${tool} arguments: ${detail}`);
    }
  };

const decodeReadArgs = withToolName("scuttle_bot_read", Schema.decodeUnknownSync(ReadArgs));
const decodeMessageArgs = withToolName(
  "scuttle_bot_message",
  Schema.decodeUnknownSync(MessageArgs),
);

const dispatchBotsTool = (
  bots: BotMessaging,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_bots_list":
      return Effect.runPromise(bots.listBots());
    case "scuttle_bot_read": {
      const input = decodeReadArgs(args);
      return Effect.runPromise(bots.readBot(input.bot, input.messages ?? DEFAULT_READ_COUNT));
    }
    case "scuttle_bot_message": {
      const input = decodeMessageArgs(args);
      const waitSeconds =
        input.wait === true ? (input.timeoutSeconds ?? DEFAULT_WAIT_SECONDS) : undefined;
      return Effect.runPromise(
        bots.messageBot({
          bot: input.bot,
          message: input.message,
          from: input.from,
          waitMs: waitSeconds === undefined ? undefined : waitSeconds * 1_000,
        }),
      );
    }
    default:
      throw new UnknownToolError(
        name,
        `. Tools: ${BOTS_MCP_TOOLS.map((tool) => tool.name).join(", ")}.`,
      );
  }
};

const UNAUTHORIZED =
  "Unauthorized: send the Scuttle Bots token as `Authorization: Bearer <token>`. Run `scuttle mcp config` to print it, or connect with `scuttle mcp`.";

export const createBotsMcpHandler = (options: {
  readonly verifyAuthorization: (header: string | null) => boolean;
  readonly bots: BotMessaging;
}): ((req: Request) => Promise<Response>) =>
  createMcpHttpHandler<null>({
    serverName: "scuttle-bots",
    instructions: INSTRUCTIONS,
    authorize: (req) => {
      const origin = req.headers.get("origin");
      if (origin !== null && !isAllowedLocalOrigin(origin)) {
        return jsonRpcError(
          null,
          -32001,
          "Forbidden: browser pages cannot call this endpoint.",
          403,
        );
      }
      return options.verifyAuthorization(req.headers.get("authorization"))
        ? null
        : jsonRpcError(null, -32001, UNAUTHORIZED, 401);
    },
    listTools: () => BOTS_MCP_TOOLS,
    callTool: (name, args) => dispatchBotsTool(options.bots, name, args),
  });
