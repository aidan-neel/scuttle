import type { Database } from "bun:sqlite";
import { type Agent, MessageAvatar, type MessageSender } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { AgentId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import { readCaptains } from "./captain/captainStore.ts";
import { readThreadById } from "./threadStore.ts";

export type MessageTarget = Pick<
  Agent,
  | "id"
  | "name"
  | "kind"
  | "projectId"
  | "projectName"
  | "projectPath"
  | "purpose"
  | "primaryThreadId"
  | "updatedAt"
  | "lastSummary"
  | "environment"
>;

export const messageTargets = (
  db: Database,
  agents: ReadonlyArray<Agent>,
): ReadonlyArray<MessageTarget> => {
  const captains = new Map(readCaptains(db).map((c) => [c.threadId, c.captain]));
  const targets: MessageTarget[] = agents.map((agent) => {
    const captain = captains.get(agent.primaryThreadId);
    captains.delete(agent.primaryThreadId);
    return captain ? { ...agent, name: captain.name } : agent;
  });
  for (const [id, captain] of captains) {
    const thread = readThreadById(db, id);
    if (!thread) continue;
    targets.push({
      id: AgentId.make(id),
      name: captain.name,
      kind: "lead",
      primaryThreadId: id,
      projectName: thread.projectName,
      projectId: thread.projectId,
      projectPath: thread.cwd,
      purpose: captain.description ?? "",
      updatedAt: thread.updatedAt,
      ...(thread.environment ? { environment: thread.environment } : {}),
    });
  }
  return targets;
};

const safeAvatar = Schema.is(MessageAvatar);
export const messageSender = (
  db: Database,
  threadId: string,
  linked = false,
): MessageSender | null => {
  const agent = readAgentByPrimaryThreadId(db, threadId);
  const thread = readThreadById(db, threadId);
  const captain = thread?.captain;
  if (!thread || (!agent && !captain)) return null;
  const avatar =
    captain?.avatar ?? (agent ? { kind: "preset" as const, ...botAvatarFor(agent) } : undefined);
  return {
    id: agent?.id ?? thread.id,
    threadId: thread.id,
    name: captain?.name ?? agent?.name ?? thread.title,
    linked,
    ...(safeAvatar(avatar) ? { avatar } : {}),
  };
};
