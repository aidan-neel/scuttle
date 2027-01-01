import * as Schema from "effect/Schema";

const NonEmptyString = Schema.String.check(Schema.isMinLength(1));

export const ProjectId = NonEmptyString.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const ThreadId = NonEmptyString.pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;

export const TurnId = NonEmptyString.pipe(Schema.brand("TurnId"));
export type TurnId = typeof TurnId.Type;

export const ActivityId = NonEmptyString.pipe(Schema.brand("ActivityId"));
export type ActivityId = typeof ActivityId.Type;

export const ApprovalId = NonEmptyString.pipe(Schema.brand("ApprovalId"));
export type ApprovalId = typeof ApprovalId.Type;

export const ProviderId = NonEmptyString.pipe(Schema.brand("ProviderId"));
export type ProviderId = typeof ProviderId.Type;

export const AgentId = NonEmptyString.pipe(Schema.brand("AgentId"));
export type AgentId = typeof AgentId.Type;

export const AgentMemoryId = NonEmptyString.pipe(Schema.brand("AgentMemoryId"));
export type AgentMemoryId = typeof AgentMemoryId.Type;

export const AgentIssueId = NonEmptyString.pipe(Schema.brand("AgentIssueId"));
export type AgentIssueId = typeof AgentIssueId.Type;

export const AgentIssueActivityId = NonEmptyString.pipe(Schema.brand("AgentIssueActivityId"));
export type AgentIssueActivityId = typeof AgentIssueActivityId.Type;

export const AgentDelegationId = NonEmptyString.pipe(Schema.brand("AgentDelegationId"));
export type AgentDelegationId = typeof AgentDelegationId.Type;

export const AgentDelegationQuestionId = NonEmptyString.pipe(
  Schema.brand("AgentDelegationQuestionId"),
);
export type AgentDelegationQuestionId = typeof AgentDelegationQuestionId.Type;

export const AgentCheckInId = NonEmptyString.pipe(Schema.brand("AgentCheckInId"));
export type AgentCheckInId = typeof AgentCheckInId.Type;

export const PreviewTabId = NonEmptyString.pipe(Schema.brand("PreviewTabId"));
export type PreviewTabId = typeof PreviewTabId.Type;

export const PrWatchId = NonEmptyString.pipe(Schema.brand("PrWatchId"));
export type PrWatchId = typeof PrWatchId.Type;

export const ScheduledTaskId = NonEmptyString.pipe(Schema.brand("ScheduledTaskId"));
export type ScheduledTaskId = typeof ScheduledTaskId.Type;

export const ScheduledTaskRunId = NonEmptyString.pipe(Schema.brand("ScheduledTaskRunId"));
export type ScheduledTaskRunId = typeof ScheduledTaskRunId.Type;

export const DesignFileId = NonEmptyString.pipe(Schema.brand("DesignFileId"));
export type DesignFileId = typeof DesignFileId.Type;

export const DesignPageId = NonEmptyString.pipe(Schema.brand("DesignPageId"));
export type DesignPageId = typeof DesignPageId.Type;

export const DesignArtboardId = NonEmptyString.pipe(Schema.brand("DesignArtboardId"));
export type DesignArtboardId = typeof DesignArtboardId.Type;

export const DesignCommentId = NonEmptyString.pipe(Schema.brand("DesignCommentId"));
export type DesignCommentId = typeof DesignCommentId.Type;

export const McpServerId = NonEmptyString.pipe(Schema.brand("McpServerId"));
export type McpServerId = typeof McpServerId.Type;

export const DevServerId = NonEmptyString.pipe(Schema.brand("DevServerId"));
export type DevServerId = typeof DevServerId.Type;

export const TunnelId = NonEmptyString.pipe(Schema.brand("TunnelId"));
export type TunnelId = typeof TunnelId.Type;

export const ReviewId = NonEmptyString.pipe(Schema.brand("ReviewId"));
export type ReviewId = typeof ReviewId.Type;

export const ReviewFindingId = NonEmptyString.pipe(Schema.brand("ReviewFindingId"));
export type ReviewFindingId = typeof ReviewFindingId.Type;

export const ReviewMessageId = NonEmptyString.pipe(Schema.brand("ReviewMessageId"));
export type ReviewMessageId = typeof ReviewMessageId.Type;

export const FolderId = NonEmptyString.pipe(Schema.brand("FolderId"));
export type FolderId = typeof FolderId.Type;

export const ThreadAskId = NonEmptyString.pipe(Schema.brand("ThreadAskId"));
export type ThreadAskId = typeof ThreadAskId.Type;

export const GoalId = NonEmptyString.pipe(Schema.brand("GoalId"));
export type GoalId = typeof GoalId.Type;

export const GoalPointId = NonEmptyString.pipe(Schema.brand("GoalPointId"));
export type GoalPointId = typeof GoalPointId.Type;

export const SwarmId = NonEmptyString.pipe(Schema.brand("SwarmId"));
export type SwarmId = typeof SwarmId.Type;

export const DriveRevisionId = NonEmptyString.pipe(Schema.brand("DriveRevisionId"));
export type DriveRevisionId = typeof DriveRevisionId.Type;

export const HunkVerdictId = NonEmptyString.pipe(Schema.brand("HunkVerdictId"));
export type HunkVerdictId = typeof HunkVerdictId.Type;

export const SubagentRunId = NonEmptyString.pipe(Schema.brand("SubagentRunId"));
export type SubagentRunId = typeof SubagentRunId.Type;

export const MessageVersionId = NonEmptyString.pipe(Schema.brand("MessageVersionId"));
export type MessageVersionId = typeof MessageVersionId.Type;

export const isProjectId = Schema.is(ProjectId);
export const isThreadId = Schema.is(ThreadId);
export const isAgentId = Schema.is(AgentId);
