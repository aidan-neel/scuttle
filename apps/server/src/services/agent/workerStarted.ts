import type { Database } from "bun:sqlite";
import type { AgentDelegation, AgentIssue } from "@scuttle/contracts";
import type { EventBus } from "../EventBus.ts";
import { readAgentById } from "./agentStore.ts";
import { readIssueById } from "./agentWorkStore.ts";
import { isStartable, saveAutomaticIssueUpdate } from "./agentIssueTransitions.ts";

export const markStarted = (
  db: Database,
  eventBus: EventBus["Service"],
  delegation: AgentDelegation,
  automated: boolean,
) => {
  const agent = delegation.agentId ? readAgentById(db, delegation.agentId) : null;
  const { childThreadId, key } = delegation;
  const linkedIssue =
    delegation.issueId && agent ? readIssueById(db, agent.id, delegation.issueId) : null;
  if (linkedIssue && agent) {
    const updatedIssue: AgentIssue = {
      ...linkedIssue,
      assignedThreadId: childThreadId,
      assignee:
        !automated && linkedIssue.assignee.kind === "unassigned"
          ? { kind: "agent", agentId: agent.id }
          : linkedIssue.assignee,
      state: isStartable(linkedIssue.state) ? "in_progress" : linkedIssue.state,
      updatedAt: new Date().toISOString(),
    };
    saveAutomaticIssueUpdate(db, eventBus, linkedIssue, updatedIssue, `when ${key} started`);
  }
  if (agent) {
    const refreshed = readAgentById(db, agent.id);
    if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
  }
  return delegation;
};
