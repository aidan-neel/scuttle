import { USER_NOTE_CLOSE, USER_NOTE_OPEN } from "@scuttle/shared/questionReply";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export const SEND_TO_USER_TOOL = "scuttle_send_to_user";

const MESSAGE_LIMIT = 20_000;

const SendToUserArgs = Schema.Struct({
  message: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(MESSAGE_LIMIT)),
});

const decodeSendToUserArgs = Schema.decodeUnknownSync(SendToUserArgs);

export const SPEECH_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: SEND_TO_USER_TOOL,
    title: "Message the User",
    description:
      "Send the user one chat message, shown right away. In a lead's chat this is the only way your words reach them: they never see your normal text, thinking, or tool calls. When the user writes, call this before any other tool: with the answer, or with one sentence on what you're taking on. After that, send only finished outcomes, combined into one message when they belong together, plus anything urgent, scope-changing or blocked on the user. Keep each message to a sentence or two unless the user wants detail, and don't send progress updates. Ask questions with scuttle_ask_user instead.",
    inputSchema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          minLength: 1,
          maxLength: MESSAGE_LIMIT,
          description: "The message, in Markdown, written to the user.",
        },
      },
      required: ["message"],
    },
  },
];

export const SPEECH_MCP_TOOL_NAMES = SPEECH_MCP_TOOLS.map((tool) => tool.name);

interface SpeechMcpServices {
  /** Returns false when the thread's running turn answers with its normal reply. */
  readonly sendToUser: (threadId: string, message: string) => Promise<boolean>;
}

export const dispatchSpeechMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  services: SpeechMcpServices,
): Promise<unknown> => {
  if (name !== SEND_TO_USER_TOOL) throw new Error(`Unknown speech MCP tool: ${name}`);
  const { message } = decodeSendToUserArgs(args);
  if (!(await services.sendToUser(session.threadId, message))) {
    throw new Error(
      `Nothing was sent. This turn is answered with your normal reply, so write the message there instead. If you are answering a waiting worker, wrap it in ${USER_NOTE_OPEN}...${USER_NOTE_CLOSE} after the answer, or it goes to the worker.`,
    );
  }
  return {
    delivered: true,
    note: "The user has this message, so don't repeat it. They still can't see your normal text. Send another message only for something new they need.",
  };
};
