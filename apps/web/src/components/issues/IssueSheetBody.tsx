import {
  ExternalLink as ExternalLinkIcon,
  GitPullRequest as GitPullRequestIcon,
  Link as LinkIcon,
  Message as MessageIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { openExternalLinkClick } from "@/components/git/gitApi.ts";
import { ComposerUploadStatus } from "@/components/home/ComposerEmbedNode.tsx";
import { ImageAttachmentList, isImageAttachment } from "@/components/thread/ImageAttachments.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type ActivityFilter, type ActivityLoad, IssueActivityFeed } from "./IssueActivityFeed.tsx";
import { IssueCommentComposer } from "./IssueCommentComposer.tsx";
import { IssueDescription } from "./IssueDescription.tsx";
import { IssueDueDatePicker } from "./IssueDueDatePicker.tsx";
import {
  IssueAssigneePicker,
  IssueLabelsPicker,
  IssuePriorityPicker,
  IssueStatePicker,
} from "./IssuePropertyPickers.tsx";
import { IssueRelatedPicker } from "./IssueRelatedPicker.tsx";
import { IssueRunButton } from "./IssueRunButton.tsx";
import { IssueSheetTitle } from "./IssueSheetTitle.tsx";
import { useIssueImageAttach } from "./useIssueImageAttach.ts";
import { issueRunner, useRunIssue } from "./useRunIssue.ts";

const CHIP_CLASS =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-control bg-raised px-2.5 text-label font-medium text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-selected hover:text-fg focus-visible:shadow-focus data-popup-open:bg-selected";

const LINK_ROW_CLASS =
  "flex h-8 w-full items-center gap-2.5 rounded-control px-2 text-left text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus";

const displayUrl = (href: string) => {
  const url = URL.parse(href);
  return url === null ? href : `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
};

interface IssueSheetBodyProps {
  readonly issue: AgentIssue;
  readonly agents: ReadonlyArray<Agent>;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly titleId: string;
  readonly onSelectIssue: (issue: AgentIssue) => void;
}

export function IssueSheetBody({
  issue,
  agents,
  allIssues,
  titleId,
  onSelectIssue,
}: IssueSheetBodyProps) {
  const runIssue = useRunIssue();
  const { updateIssue, loadIssueActivities, loadAgentDetail } = useWorkspaceActions();
  const activities = useWorkspaceSelector((s) => s.issueActivities[issue.id]);
  const ownerWorkLoaded = useWorkspaceSelector((s) => s.agentWork[issue.agentId] !== undefined);
  const thread = useWorkspaceSelector((s) =>
    issue.assignedThreadId === undefined
      ? undefined
      : s.threads.find((candidate) => candidate.id === issue.assignedThreadId),
  );
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<{
    readonly issueId: string;
    readonly attempt: number;
    readonly status: ActivityLoad;
  }>({ issueId: issue.id, attempt: 0, status: "loading" });
  const [error, setError] = useState<{ readonly issueId: string; readonly text: string } | null>(
    null,
  );
  const [running, setRunning] = useState(false);
  const [scrollToActivity, setScrollToActivity] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const owner = agents.find((agent) => agent.id === issue.agentId);
  const runner = issueRunner(issue, agents);
  const activityLoad =
    load.issueId === issue.id && load.attempt === attempt ? load.status : "loading";
  const visibleError = error?.issueId === issue.id ? error.text : null;
  const images = (issue.attachments ?? []).filter(isImageAttachment);
  const related = issue.relatedIssueId
    ? allIssues.find((candidate) => candidate.id === issue.relatedIssueId)
    : undefined;

  useEffect(() => {
    let active = true;
    const settle = (status: ActivityLoad) => {
      if (active) setLoad({ issueId: issue.id, attempt, status });
    };
    loadIssueActivities(issue.agentId, issue.id).then(
      () => settle("ready"),
      () => settle("error"),
    );
    return () => {
      active = false;
    };
  }, [issue.agentId, issue.id, attempt]);

  useEffect(() => {
    if (!ownerWorkLoaded) void loadAgentDetail(issue.agentId).catch(() => undefined);
  }, [issue.agentId, ownerWorkLoaded]);

  useEffect(() => {
    if (scrollToActivity === null) return;
    const node = scrollRef.current?.querySelector(`[data-activity-id="${scrollToActivity}"]`);
    if (!node) return;
    node.scrollIntoView({ block: "nearest" });
    setScrollToActivity(null);
  }, [scrollToActivity, activities]);

  const fail = (err: unknown, fallback: string) =>
    setError({ issueId: issue.id, text: describeApiError(err, fallback) });

  const patch = (input: UpdateIssueInput) => {
    setError(null);
    return updateIssue(issue.agentId, issue.id, { ...input, actor: "user" }).then(
      () => true,
      (err: unknown) => {
        fail(err, "The change was not saved.");
        return false;
      },
    );
  };

  const runWithAgent = async () => {
    if (running || runner === undefined) return;
    setRunning(true);
    setError(null);
    try {
      await runIssue(issue, runner);
    } catch (err) {
      fail(err, `${runner.name} could not start this issue.`);
    } finally {
      setRunning(false);
    }
  };

  const hasLinks =
    issue.assignedThreadId !== undefined ||
    issue.prNumber !== undefined ||
    issue.prUrl !== undefined ||
    related !== undefined ||
    issue.externalUrl !== undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[45rem] px-6 pt-3 pb-6">
          <IssueSheetTitle
            id={titleId}
            issueId={issue.id}
            title={issue.title}
            onRename={(title) => void patch({ title })}
          />
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <IssueStatePicker
              value={issue.state}
              className={CHIP_CLASS}
              onChange={(state) => state !== issue.state && void patch({ state })}
            />
            <IssuePriorityPicker
              value={issue.priority}
              className={CHIP_CLASS}
              onChange={(priority) => priority !== issue.priority && void patch({ priority })}
            />
            <IssueAssigneePicker
              assignee={issue.assignee}
              agents={agents}
              className={CHIP_CLASS}
              onChange={(assignee) => void patch({ assignee })}
            />
            <IssueDueDatePicker
              value={issue.dueDate ?? null}
              className={CHIP_CLASS}
              onChange={(dueDate) => void patch({ dueDate })}
            />
            <IssueLabelsPicker
              labels={issue.labels}
              className={CHIP_CLASS}
              onChange={(labels) => void patch({ labels })}
            />
            {related === undefined && (
              <IssueRelatedPicker
                issue={issue}
                allIssues={allIssues}
                onChange={(relatedIssueId) => void patch({ relatedIssueId })}
                triggerClassName={CHIP_CLASS}
              >
                <Icon icon={LinkIcon} className="size-3.5 text-fg-muted" />
                <span>Link</span>
              </IssueRelatedPicker>
            )}
          </div>

          {visibleError !== null && (
            <p role="alert" className="mt-3 text-label text-danger">
              {visibleError}
            </p>
          )}

          <div className="mt-4">
            <PastableDescription
              key={`description-${issue.id}`}
              issue={issue}
              ownerName={owner?.name ?? "An agent"}
              onSave={(description) => patch({ description })}
            />
            {images.length > 0 && (
              <ImageAttachmentList key={issue.id} attachments={images} className="mt-3" />
            )}
          </div>

          {hasLinks && (
            <div className="-mx-2 mt-3 flex flex-col">
              {issue.assignedThreadId && (
                <Link
                  tabIndex={0}
                  to="/threads/$threadId"
                  params={{ threadId: issue.assignedThreadId }}
                  className={LINK_ROW_CLASS}
                >
                  <Icon icon={MessageIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
                  <span className="min-w-0 truncate">{thread?.title ?? "Open thread"}</span>
                </Link>
              )}
              {(issue.prNumber !== undefined || issue.prUrl !== undefined) &&
                (issue.prUrl ? (
                  <a
                    tabIndex={0}
                    href={issue.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={openExternalLinkClick}
                    className={LINK_ROW_CLASS}
                  >
                    <Icon
                      icon={GitPullRequestIcon}
                      className="size-[1.0625rem] shrink-0 text-fg-muted"
                    />
                    <span className="min-w-0 truncate">
                      {issue.prNumber !== undefined
                        ? `Pull request #${issue.prNumber}`
                        : displayUrl(issue.prUrl)}
                    </span>
                  </a>
                ) : (
                  <div className={LINK_ROW_CLASS}>
                    <Icon
                      icon={GitPullRequestIcon}
                      className="size-[1.0625rem] shrink-0 text-fg-muted"
                    />
                    <span className="min-w-0 truncate tabular-nums">
                      Pull request #{issue.prNumber}
                    </span>
                  </div>
                ))}
              {related && (
                <div className="group/related flex items-center">
                  <button
                    type="button"
                    tabIndex={0}
                    onClick={() => onSelectIssue(related)}
                    className={LINK_ROW_CLASS}
                  >
                    <Icon icon={LinkIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
                    <span className="min-w-0 truncate">Related to {related.title}</span>
                  </button>
                  <button
                    type="button"
                    tabIndex={0}
                    aria-label="Clear related issue"
                    onClick={() => void patch({ relatedIssueId: null })}
                    className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-control text-fg-muted opacity-0 outline-none transition-opacity group-hover/related:opacity-100 hover:bg-(--wash) hover:text-fg focus-visible:opacity-100 focus-visible:shadow-focus"
                  >
                    <Icon icon={XIcon} className="size-3.5" />
                  </button>
                </div>
              )}
              {issue.externalUrl && (
                <a
                  tabIndex={0}
                  href={issue.externalUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={openExternalLinkClick}
                  className={LINK_ROW_CLASS}
                >
                  <Icon
                    icon={ExternalLinkIcon}
                    className="size-[1.0625rem] shrink-0 text-fg-muted"
                  />
                  <span className="min-w-0 truncate">{displayUrl(issue.externalUrl)}</span>
                </a>
              )}
            </div>
          )}

          {runner !== undefined && (
            <IssueRunButton
              botName={runner.name}
              avatar={botAvatarFor(runner)}
              running={running}
              onRun={() => void runWithAgent()}
            />
          )}

          <IssueActivityFeed
            activities={activities}
            load={activityLoad}
            onRetry={() => setAttempt((n) => n + 1)}
            filter={filter}
            onFilterChange={setFilter}
            agents={agents}
            issueAgent={owner}
          />
        </div>
      </div>
      <IssueCommentComposer
        issue={issue}
        agents={agents}
        filesRoot={owner?.projectPath}
        onPosted={(activity) => {
          if (filter === "updates") setFilter("all");
          setScrollToActivity(activity.id);
        }}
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
