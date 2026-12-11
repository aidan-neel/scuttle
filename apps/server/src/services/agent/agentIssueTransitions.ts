import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type AgentDelegation,
  type AgentIssue,
  type AgentIssueActivity,
  type AgentIssueState,
  isActiveDelegationStatus,
} from "@scuttle/contracts";
import { AgentIssueActivityId } from "@scuttle/shared/ids";
import type * as EventBus from "../EventBus.ts";
import {
  insertIssueActivity,
  listOtherIssueWorkers,
  readIssueById,
  updateIssueRow,
} from "./agentIssueStore.ts";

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

/** A failed round left the issue in Needs you, so a retry takes it back to In progress. */
export const isStartable = (state: AgentIssueState): boolean =>
  state === "backlog" || state === "todo" || state === "needs_you";

const roundOutcome = (statuses: ReadonlyArray<string>): AgentIssueState => {
  if (statuses.some((status) => status === "completed" || status === "needs_review"))
    return "in_review";
  if (statuses.includes("failed")) return "needs_you";
  return "todo";
};

interface SettledPr {
  readonly url?: string | undefined;
  readonly number?: number | undefined;
}

/**
 * Records a settled worker on its linked issue once no other worker on it is active, whichever
 * worker settles last. It reaches In review when a worker of this round finished its work,
 * Needs you when none did and one failed, and Todo when every one was canceled.
 */
export const advanceLinkedIssue = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  settled: AgentDelegation,
  pr: SettledPr = {},
): void => {
  const issue =
    settled.issueId && settled.agentId ? readIssueById(db, settled.agentId, settled.issueId) : null;
  if (!issue) return;
  const others = listOtherIssueWorkers(db, issue.id, settled.id);
  const round = [
    settled.status,
    ...others.filter((o) => (o.completedAt ?? "") >= settled.createdAt).map((o) => o.status),
  ];
  const isWorkable =
    issue.state === "backlog" || issue.state === "todo" || issue.state === "in_progress";
  const allSettled = !others.some((o) => isActiveDelegationStatus(o.status));
  const outcome = roundOutcome(round);
  const next: AgentIssue = {
    ...issue,
    state: isWorkable && allSettled ? outcome : issue.state,
    ...omitUndefined({ prUrl: pr.url || undefined, prNumber: pr.number }),
    updatedAt: settled.completedAt ?? new Date().toISOString(),
  };
  saveAutomaticIssueUpdate(
    db,
    eventBus,
    issue,
    next,
    `when ${settled.key ?? settled.title} finished`,
  );
};
