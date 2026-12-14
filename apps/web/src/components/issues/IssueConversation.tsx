import type { Agent, AgentIssue, AgentIssueActivity } from "@scuttle/contracts";
import { ComposerUploadStatus } from "@/components/home/ComposerEmbedNode.tsx";
import { ImageAttachmentList, isImageAttachment } from "@/components/thread/ImageAttachments.tsx";
import { type ActivityFilter, type ActivityLoad, IssueActivityFeed } from "./IssueActivityFeed.tsx";
import { IssueDescription } from "./IssueDescription.tsx";
import { formatRelativeIssueTime } from "./issueMeta.ts";
import { useIssueImageAttach } from "./useIssueImageAttach.ts";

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
  const opener = issue.createdBy === "agent" ? (owner?.name ?? "A Scuttlehead") : "You";

  return (
    <div className="min-w-0">
      <p className="mb-2 text-meta text-fg-muted">
        {opener} opened this{" "}
        <time dateTime={issue.createdAt}>{formatRelativeIssueTime(issue.createdAt)}</time>
      </p>
      <PastableDescription
        key={`description-${issue.id}`}
        issue={issue}
        ownerName={owner?.name ?? "A Scuttlehead"}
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

function PastableDescription({
  issue,
  ownerName,
  onSave,
}: {
  readonly issue: AgentIssue;
  readonly ownerName: string;
  readonly onSave: (description: string) => Promise<boolean>;
}) {
  const pasted = useIssueImageAttach(issue);

  return (
    <>
      <IssueDescription
        issue={issue}
        ownerName={ownerName}
        onSave={onSave}
        onPasteImages={pasted.addImages}
      />
      {(pasted.uploadingCount > 0 || pasted.uploadError !== null) && (
        <div className="-mx-2 mt-2 flex">
          <ComposerUploadStatus
            uploadingCount={pasted.uploadingCount}
            uploadError={pasted.uploadError}
            onDismissError={pasted.clearUploadError}
            messageClassName="break-words"
          />
        </div>
      )}
    </>
  );
}
