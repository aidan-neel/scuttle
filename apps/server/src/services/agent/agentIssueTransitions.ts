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
  activityIfUnchanged?: string,
): void => {
  const changed = before.state !== after.state;
  const body = changed ? describeStateMove(before.state, after.state, cause) : activityIfUnchanged;
  const activity: AgentIssueActivity | null = body
    ? {
        id: AgentIssueActivityId.make(crypto.randomUUID()),
        issueId: after.id,
        agentId: after.agentId,
        actorKind: "agent",
        actorAgentId: after.agentId,
        kind: changed ? "state_changed" : "updated",
        body,
        createdAt: after.updatedAt,
      }
    : null;
  db.transaction(() => {
    updateIssueRow(db, after);
    if (activity) insertIssueActivity(db, activity);
  })();
  eventBus.publishSync({ kind: "agent.issue.upserted", issue: after });
  if (activity) eventBus.publishSync({ kind: "agent.issue.activity.created", activity });
};

export const isStartable = (state: AgentIssueState): boolean =>
  state === "backlog" || state === "todo";

const roundOutcome = (statuses: ReadonlyArray<string>): AgentIssueState =>
  statuses.some((status) => status === "completed" || status === "needs_review")
    ? "in_review"
    : "todo";

interface SettledPr {
  readonly url?: string | undefined;
  readonly number?: number | undefined;
}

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
  const isWorkable = isStartable(issue.state) || issue.state === "in_progress";
  const allSettled = !others.some((o) => isActiveDelegationStatus(o.status));
  const outcome = roundOutcome(round);
  const next: AgentIssue = {
    ...issue,
    state: isWorkable && allSettled ? outcome : issue.state,
    ...omitUndefined({ prUrl: pr.url || undefined, prNumber: pr.number }),
    updatedAt: settled.completedAt ?? new Date().toISOString(),
  };
  const worker = settled.key ?? settled.title;
  const failed = settled.status === "failed";
  saveAutomaticIssueUpdate(
    db,
    eventBus,
    issue,
    next,
    `when ${worker} ${failed ? "failed" : "finished"}`,
    failed ? `${worker} failed.` : undefined,
  );
};
