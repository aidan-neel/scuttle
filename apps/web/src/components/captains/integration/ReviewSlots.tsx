import type { GitTargetRef } from "@scuttle/client-runtime";
import type { ReviewFinding, ReviewSummary, Thread } from "@scuttle/contracts";
import { useState } from "react";
import { useTask } from "@/components/agents/useTask.ts";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { GitSurface } from "@/components/preview/GitSurface.tsx";
import { worktreeFolder } from "@/components/reviews/reviewThread.ts";
import { useReviews, useReviewStore } from "@/components/reviews/useReviews.ts";
import { Button } from "@/components/ui/Button.tsx";
import { CaptainDiffReviewTab } from "../review/index.ts";

const placeOf = ({ filePath, startLine, endLine }: ReviewFinding) => {
  if (startLine === undefined) return filePath;
  return endLine === undefined || endLine === startLine
    ? `${filePath}:${startLine}`
    : `${filePath}:${startLine}-${endLine}`;
};

export const fixPrompt = (findings: ReadonlyArray<ReviewFinding>): string =>
  [
    findings.length === 1 ? "Fix this review finding." : "Fix these review findings.",
    ...findings.map((finding) =>
      [
        `${finding.title} (${placeOf(finding)})`,
        finding.summary,
        finding.evidence,
        ...(finding.suggestedPatch === undefined
          ? []
          : [`Suggested patch:\n${finding.suggestedPatch}`]),
      ]
        .filter((part) => part !== "")
        .join("\n\n"),
    ),
  ].join("\n\n---\n\n");

interface ReviewSlotProps {
  readonly thread: Thread;
  readonly git: GitStatusState;
  readonly gitTarget: GitTargetRef;
  readonly onSendToThread: (prompt: string) => Promise<void>;
}

type View = "changes" | "review";

function ReviewedChanges({
  thread,
  git,
  gitTarget,
  onSendToThread,
  kind,
  review,
  onStart,
}: ReviewSlotProps & {
  readonly kind: "changes" | "requests";
  readonly review: ReviewSummary | undefined;
  /** Starts a first review. Left out where the pane has nothing to start one from. */
  readonly onStart?: () => Promise<{ readonly id: string }>;
}) {
  const [picked, setPicked] = useState<View | null>(null);
  const [startedId, setStartedId] = useState<string | null>(null);
  const task = useTask();
  const reviewId = startedId ?? review?.id ?? null;
  const view = reviewId === null ? "changes" : (picked ?? "review");
  const start = () =>
    void task.run(async () => {
      if (onStart === undefined) return;
      const started = await onStart();
      setStartedId(started.id);
      setPicked("review");
    }, "Could not start the review.");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(reviewId !== null || onStart !== undefined) && (
        <div className="flex h-10 shrink-0 items-center gap-0.5 px-3">
          {reviewId === null ? (
            <Button size="sm" disabled={task.busy} onClick={start}>
              Review
            </Button>
          ) : (
            (["review", "changes"] as const).map((option) => (
              <Button
                key={option}
                variant="ghost"
                size="sm"
                aria-pressed={view === option}
                onClick={() => setPicked(option)}
                className="aria-pressed:bg-selected aria-pressed:text-fg"
              >
                {option === "review" ? "Review" : kind === "changes" ? "Changes" : "Pull requests"}
              </Button>
            ))
          )}
          {task.error !== null && (
            <span role="alert" className="min-w-0 truncate pl-2 text-label text-danger">
              {task.error}
            </span>
          )}
        </div>
      )}
      {view === "review" && reviewId !== null ? (
        <CaptainDiffReviewTab
          threadId={thread.id}
          reviewId={reviewId}
          onFixFindings={(findings) => onSendToThread(fixPrompt(findings))}
          onReviewStarted={setStartedId}
        />
      ) : (
        <GitSurface kind={kind} target={gitTarget} git={git} />
      )}
    </div>
  );
}

const useThreadReviews = (thread: Thread): ReadonlyArray<ReviewSummary> => {
  const reviews = useReviews();
  return reviews.kind === "ready"
    ? reviews.value
        .filter(({ worktreePath }) => worktreePath === worktreeFolder(thread))
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];
};

export function DiffSlot(props: ReviewSlotProps) {
  const { thread, git } = props;
  const store = useReviewStore();
  const review = useThreadReviews(thread).find(({ target }) => target.kind !== "pull_request");
  const changed = git.status?.kind === "repo" && git.status.files.length > 0;
  const start = () =>
    store.create({
      projectId: thread.projectId,
      threadId: thread.id,
      target: { kind: "uncommitted", stagedOnly: false },
    });
  return (
    <ReviewedChanges
      {...props}
      kind="changes"
      review={review}
      {...(changed && { onStart: start })}
    />
  );
}

export function PullRequestSlot({
  number,
  ...props
}: ReviewSlotProps & { readonly number: number | null }) {
  const reviews = useReviews();
  const review =
    reviews.kind === "ready" && number !== null
      ? reviews.value
          .filter(({ projectId }) => projectId === props.thread.projectId)
          .find(({ target }) => target.kind === "pull_request" && target.prNumber === number)
      : undefined;
  return <ReviewedChanges key={number} {...props} kind="requests" review={review} />;
}
