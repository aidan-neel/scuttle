import { AgentId, AgentIssueActivityId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { GithubIssueLink } from "./githubIssues.ts";
import { UploadedAttachment } from "./threadAttachments.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

export const MAX_ISSUE_ATTACHMENTS = 20;

const isRealCalendarDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const [year, month, day] = match.slice(1).map(Number);
  if (!year || !month || !day || month > 12) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
};

export const CalendarDate = Schema.String.check(
  Schema.makeFilter(isRealCalendarDate, {
    expected: "a calendar date in YYYY-MM-DD form, such as 2026-11-29",
  }),
);
export type CalendarDate = typeof CalendarDate.Type;

export const AgentIssueState = Schema.Literals([
  "needs_you",
  "in_review",
  "in_progress",
  "waiting",
  "todo",
  "backlog",
  "done",
  "canceled",
]);
export type AgentIssueState = typeof AgentIssueState.Type;

export const AgentIssuePriority = Schema.Literals(["urgent", "high", "normal", "low", "none"]);
export type AgentIssuePriority = typeof AgentIssuePriority.Type;

export const IssueActorKind = Schema.Literals(["user", "agent"]);
export type IssueActorKind = typeof IssueActorKind.Type;

export const AgentIssueAssignee = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["unassigned"]) }),
  Schema.Struct({ kind: Schema.Literals(["user"]) }),
  Schema.Struct({ kind: Schema.Literals(["agent"]), agentId: AgentId }),
]);
export type AgentIssueAssignee = typeof AgentIssueAssignee.Type;

export const AgentIssueActivityKind = Schema.Literals([
  "comment",
  "created",
  "state_changed",
  "assignee_changed",
  "priority_changed",
  "updated",
]);
export type AgentIssueActivityKind = typeof AgentIssueActivityKind.Type;

export const AgentIssueActivity = Schema.Struct({
  id: AgentIssueActivityId,
  issueId: AgentIssueId,
  agentId: AgentId,
  actorKind: IssueActorKind,
  actorAgentId: Schema.optionalKey(AgentId),
  kind: AgentIssueActivityKind,
  body: Schema.String,
  createdAt: Schema.String,
});
export type AgentIssueActivity = typeof AgentIssueActivity.Type;

export const AgentIssue = Schema.Struct({
  id: AgentIssueId,
  agentId: AgentId,
  key: Schema.String,
  link: Schema.optionalKey(Schema.String),
  title: Schema.String,
  description: Schema.String,
  state: AgentIssueState,
  priority: AgentIssuePriority,
  assignee: AgentIssueAssignee,
  createdBy: IssueActorKind,
  labels: Schema.Array(Schema.String),
  dueDate: Schema.optionalKey(Schema.String),
  attachments: Schema.optionalKey(Schema.Array(UploadedAttachment)),
  relatedIssueId: Schema.optionalKey(AgentIssueId),
  commentCount: Schema.optionalKey(Schema.Number),
  externalUrl: Schema.optionalKey(Schema.String),
  github: Schema.optionalKey(GithubIssueLink),
  assignedThreadId: Schema.optionalKey(ThreadId),
  prNumber: Schema.optionalKey(Schema.Number),
  prUrl: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type AgentIssue = typeof AgentIssue.Type;

export const CreateIssueInput = Schema.Struct({
  key: Schema.optionalKey(NonEmpty),
  title: NonEmpty,
  description: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(AgentIssueState),
  priority: Schema.optionalKey(AgentIssuePriority),
  assignee: Schema.optionalKey(AgentIssueAssignee),
  createdBy: Schema.optionalKey(IssueActorKind),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  dueDate: Schema.optionalKey(CalendarDate),
  attachmentIds: Schema.optionalKey(
    Schema.Array(NonEmpty).check(Schema.isMaxLength(MAX_ISSUE_ATTACHMENTS)),
  ),
  relatedIssueId: Schema.optionalKey(AgentIssueId),
  externalUrl: Schema.optionalKey(Schema.String),
  prNumber: Schema.optionalKey(Schema.Number),
  prUrl: Schema.optionalKey(Schema.String),
  actor: Schema.optionalKey(IssueActorKind),
  notifyAgent: Schema.optionalKey(Schema.Boolean),
});
export type CreateIssueInput = typeof CreateIssueInput.Type;

export const UpdateIssueInput = Schema.Struct({
  title: Schema.optionalKey(NonEmpty),
  description: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(AgentIssueState),
  priority: Schema.optionalKey(AgentIssuePriority),
  assignee: Schema.optionalKey(AgentIssueAssignee),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  dueDate: Schema.optionalKey(Schema.NullOr(CalendarDate)),
  relatedIssueId: Schema.optionalKey(Schema.NullOr(AgentIssueId)),
  externalUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  assignedThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  prNumber: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  prUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  addAttachmentIds: Schema.optionalKey(
    Schema.Array(NonEmpty).check(Schema.isMaxLength(MAX_ISSUE_ATTACHMENTS)),
  ),
  actor: Schema.optionalKey(IssueActorKind),
  notifyAgent: Schema.optionalKey(Schema.Boolean),
});
export type UpdateIssueInput = typeof UpdateIssueInput.Type;

export const CreateIssueCommentInput = Schema.Struct({
  body: NonEmpty,
  actor: Schema.optionalKey(IssueActorKind),
  actorAgentId: Schema.optionalKey(AgentId),
});
export type CreateIssueCommentInput = typeof CreateIssueCommentInput.Type;
