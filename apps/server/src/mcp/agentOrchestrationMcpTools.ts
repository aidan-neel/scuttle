import type { Database } from "bun:sqlite";
import { messageSender, messageTargets, type MessageTarget } from "../services/messageDirectory.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AgentService } from "../services/AgentService.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import type { BotMessaging } from "../services/botMessaging.ts";
import { describeBot, matchBot, type BotSummary } from "../services/botMessagingView.ts";
import { listQueuedTurnsByThread } from "../services/threadQueueStore.ts";
import { readThreadById } from "../services/threadStore.ts";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { environmentId, obj, s, str } from "./toolSchema.ts";

const agent = { ...str(undefined, 1), description: "Agent ID or case-insensitive name." };
export const AGENT_ORCHESTRATION_MCP_TOOLS = [
  {
    name: "scuttle_agent_list",
    title: "List persistent agents",
    description:
      "List persistent Scuttle agents across projects here or on a linked machine from scuttle_environment_links. Filter by projectId to narrow the list.",
    inputSchema: obj({ environmentId, projectId: str(undefined, 1) }, []),
  },
  {
    name: "scuttle_agent_read",
    title: "Read a persistent agent",
    description:
      "Read a persistent agent's status, last summary and recent turns here or on a linked machine.",
    inputSchema: obj(
      {
        environmentId,
        agent,
        messageId: str(undefined, 1),
        messages: { type: "integer", minimum: 1, maximum: 20, default: 6 },
      },
      ["agent"],
    ),
  },
  {
    name: "scuttle_agent_message",
    title: "Message a persistent agent",
    description:
      "Delegate work or send a message to another persistent agent here or on a linked machine. Starts if idle. Steering interrupts the current step and may cut off a command. If unsafe, the message queues. Wait for a reply or pass the returned messageId to scuttle_agent_read.",
    inputSchema: obj(
      {
        environmentId,
        agent,
        message: str(16000, 1),
        from: s,
        wait: { type: "boolean", default: false },
        timeoutSeconds: { type: "integer", minimum: 1, maximum: 600 },
      },
      ["agent", "message"],
    ),
  },
];
export const AGENT_ORCHESTRATION_MCP_TOOL_NAMES = AGENT_ORCHESTRATION_MCP_TOOLS.map(
  (tool) => tool.name,
);

const nonEmpty = Schema.String.check(Schema.isPattern(/\S/));
const integer = (max: number) =>
  Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: max }));
const decodeList = Schema.decodeUnknownSync(
  Schema.Struct({ projectId: Schema.optionalKey(nonEmpty) }),
);
const decodeRead = Schema.decodeUnknownSync(
  Schema.Struct({
    agent: nonEmpty,
    messageId: Schema.optionalKey(nonEmpty),
    messages: Schema.optionalKey(integer(20)),
  }),
);
const decodeMessage = Schema.decodeUnknownSync(
  Schema.Struct({
    agent: nonEmpty,
    message: nonEmpty.check(Schema.isMaxLength(16000)),
    from: Schema.optionalKey(Schema.String),
    wait: Schema.optionalKey(Schema.Boolean),
    timeoutSeconds: Schema.optionalKey(integer(600)),
  }),
);

const identity = (target: MessageTarget) => ({
  agentId: target.id,
  name: target.name,
  projectId: target.projectId,
  projectName: target.projectName,
  primaryThreadId: target.primaryThreadId,
  link: formatThreadLink(target.name, target.primaryThreadId),
});
const summary = (target: MessageTarget, bot: BotSummary) => ({
  ...identity(target),
  kind: target.kind,
  projectPath: target.projectPath,
  purpose: target.purpose,
  status: bot.status,
  queuedCount: bot.queuedMessages,
  lastActivityAt: bot.lastActivityAt,
  ...(target.environment ? { environment: target.environment } : {}),
});

export const dispatchAgentOrchestration = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  {
    db,
    agentSvc,
    messaging,
    guard,
  }: {
    db: Database;
    agentSvc: AgentService["Service"];
    messaging: BotMessaging;
    guard: AntigravityGuard;
  },
) => {
  const agents = messageTargets(db, await Effect.runPromise(agentSvc.list()));
  if (name === "scuttle_agent_list") {
    const { projectId } = decodeList(args);
    return {
      agents: agents
        .filter((a) => !projectId || a.projectId === projectId)
        .map((a) =>
          summary(
            a,
            describeBot(
              a,
              readThreadById(db, a.primaryThreadId),
              listQueuedTurnsByThread(db, a.primaryThreadId).length,
            ),
          ),
        ),
    };
  }
  const input = name === "scuttle_agent_read" ? decodeRead(args) : decodeMessage(args);
  const match = matchBot(agents, input.agent);
  if (match.kind === "missing")
    throw new Error(match.detail.replace("scuttle_heads_list", "scuttle_agent_list"));
  const target = match.agent;
  const sender = session.remoteSender ?? messageSender(db, session.threadId);
  if (!("message" in input)) {
    const { bot, ...detail } = await Effect.runPromise(
      messaging.readBot(target.id, input.messages ?? 6, session.threadId, input.messageId),
    );
    return { agent: summary(target, bot), ...detail };
  }
  if (target.primaryThreadId === session.threadId)
    throw new Error("An agent cannot message itself.");
  guard.assertThread(target.primaryThreadId, "messaging an agent");
  const { bot, ...result } = await Effect.runPromise(
    messaging.messageBot({
      bot: target.id,
      message: input.message,
      sender,
      replyTo: session.threadId,
      from: sender?.name ?? input.from ?? "another Scuttle agent",
      waitMs: input.wait ? (input.timeoutSeconds ?? 60) * 1000 : undefined,
    }),
  );
  return {
    ...result,
    agent: identity(target),
    ...("hint" in result && typeof result.hint === "string"
      ? { hint: result.hint.replace("scuttle_head_read", "scuttle_agent_read") }
      : {}),
  };
};
