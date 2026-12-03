import type { Agent, AgentIssue, AgentIssueActivity } from "@scuttle/contracts";
import { ImageAttachmentList, isImageAttachment } from "@/components/thread/ImageAttachments.tsx";
import { type ActivityFilter, type ActivityLoad, IssueActivityFeed } from "./IssueActivityFeed.tsx";
import { IssueDescription } from "./IssueDescription.tsx";
import { formatRelativeIssueTime } from "./issueMeta.ts";

interface IssueConversationProps {
  readonly issue: AgentIssue;
  readonly owner: Agent | undefined;
  readonly agents: ReadonlyArray<Agent>;
  readonly activities: ReadonlyArray<AgentIssueActivity> | undefined;
  readonly activityLoad: ActivityLoad;
  readonly onRetryActivity: () => void;
  readonly filter: ActivityFilter;
  readonly onFilterChange: (filter: ActivityFilter) => void;
  readonly onSaveDescription: (description: string) => Promise<boolean>;
}

export function IssueConversation({
  issue,
  owner,
  agents,
  activities,
  activityLoad,
  onRetryActivity,
  filter,
  onFilterChange,
  onSaveDescription,
}: IssueConversationProps) {
  const images = (issue.attachments ?? []).filter(isImageAttachment);
  const opener = issue.createdBy === "agent" ? (owner?.name ?? "An agent") : "You";

  return (
    <div className="min-w-0">
      <p className="mb-2 text-meta text-fg-muted">
        {opener} opened this{" "}
        <time dateTime={issue.createdAt}>{formatRelativeIssueTime(issue.createdAt)}</time>
      </p>
      <IssueDescription
        issue={issue}
        ownerName={owner?.name ?? "An agent"}
        onSave={onSaveDescription}
      />
      {images.length > 0 && (
        <ImageAttachmentList key={issue.id} attachments={images} className="mt-3" />
      )}
      <IssueActivityFeed
        activities={activities}
        load={activityLoad}
        onRetry={onRetryActivity}
        filter={filter}
        onFilterChange={onFilterChange}
        agents={agents}
        issueAgent={owner}
      />
    </div>
  );
}
