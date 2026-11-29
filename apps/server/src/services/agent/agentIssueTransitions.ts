import type { Database } from "bun:sqlite";
import type { AgentIssue, AgentIssueActivity, AgentIssueState } from "@scuttle/contracts";
import { AgentIssueActivityId } from "@scuttle/shared/ids";
import type * as EventBus from "../EventBus.ts";
import { insertIssueActivity, updateIssueRow } from "./agentIssueStore.ts";

export const ISSUE_STATE_LABELS: Record<AgentIssueState, string> = {
  needs_you: "Needs you",
  in_review: "In review",
  in_progress: "In progress",
  waiting: "Waiting",
  todo: "Todo",
  backlog: "Backlog",
  done: "Done",
  canceled: "Canceled",
};

export const describeStateMove = (
  from: AgentIssueState,
  to: AgentIssueState,
  cause?: string,
): string =>
  `Moved from ${ISSUE_STATE_LABELS[from]} to ${ISSUE_STATE_LABELS[to]}${cause ? ` ${cause}` : ""}.`;

export const saveAutomaticIssueUpdate = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  before: AgentIssue,
  after: AgentIssue,
  cause: string,
): void => {
  updateIssueRow(db, after);
  eventBus.publishSync({ kind: "agent.issue.upserted", issue: after });
  if (before.state === after.state) return;
  const activity: AgentIssueActivity = {
    id: AgentIssueActivityId.make(crypto.randomUUID()),
    issueId: after.id,
    agentId: after.agentId,
    actorKind: "agent",
    actorAgentId: after.agentId,
    kind: "state_changed",
    body: describeStateMove(before.state, after.state, cause),
    createdAt: after.updatedAt,
  };
  insertIssueActivity(db, activity);
  eventBus.publishSync({ kind: "agent.issue.activity.created", activity });
};
