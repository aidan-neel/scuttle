import { describeApiError } from "@scuttle/client-runtime";
import type { ReviewDetail, ReviewFinding } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { useState } from "react";
import { LoadFailure } from "@/components/reviews/ReviewStates.tsx";
import {
  useReviewDetail,
  useReviewProof,
  useReviewStore,
} from "@/components/reviews/useReviews.ts";
import type { GalleryImage } from "@/components/thread/markdownImages.ts";
import { Button } from "@/components/ui/Button.tsx";
import { WorkingDots } from "../primitives/index.ts";
import {
  CaptainDiffReviewView,
  IDLE_TASK,
  type PointAndPrompt,
  type TabTask,
  type TabTaskState,
} from "./CaptainDiffReviewView.tsx";
import { useCaptainHunkVerdicts } from "./captainVerdictStore.ts";

interface ReviewTabActions {
  /** Hands findings to the agent. A rejection is shown beside the button that asked. */
  readonly onFixFindings: (findings: ReadonlyArray<ReviewFinding>) => Promise<unknown>;
  /** Called with the new review's id, which the tab should then show. */
  readonly onReviewStarted?: ((reviewId: string) => void) | undefined;
  readonly pointAndPrompt?: PointAndPrompt | undefined;
  /** Replaces the one screenshot the proof names. */
  readonly screenshots?: ReadonlyArray<GalleryImage> | undefined;
}

export interface CaptainDiffReviewTabProps extends ReviewTabActions {
  readonly threadId: ThreadId;
  /** Null until this thread has been reviewed. */
  readonly reviewId: string | null;
  /** Shown as `Review` while there is no review. */
  readonly onStartReview?: (() => void) | undefined;
}

export function CaptainDiffReviewTab({
  reviewId,
  onStartReview,
  ...rest
}: CaptainDiffReviewTabProps) {
  if (reviewId === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
        <p className="text-body text-fg-secondary">No review yet</p>
        {onStartReview !== undefined && <Button onClick={onStartReview}>Review</Button>}
      </div>
    );
  }
  return <LoadedReview key={reviewId} reviewId={reviewId} {...rest} />;
}

function LoadedReview({
  reviewId,
  ...rest
}: ReviewTabActions & { readonly threadId: ThreadId; readonly reviewId: string }) {
  const detail = useReviewDetail(reviewId);

  switch (detail.kind) {
    case "loading":
      return (
        <div
          role="status"
          className="flex min-h-0 flex-1 items-center justify-center gap-2 text-label text-fg-secondary"
        >
          <WorkingDots />
          Loading review
        </div>
      );
    case "error":
      return (
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          <LoadFailure
            title="Could not load this review"
            message={detail.message}
            onRetry={detail.retry}
          />
        </div>
      );
    case "ready":
      return <ReviewBoard detail={detail.value} {...rest} />;
  }
}

function useTabTask() {
  const [state, setState] = useState<TabTaskState>(IDLE_TASK);
  const run = async (task: TabTask, fallback: string, work: () => Promise<unknown>) => {
    if (state.pending !== null) return;
    setState({ pending: task, failure: null });
    try {
      await work();
      setState(IDLE_TASK);
    } catch (cause) {
      setState({ pending: null, failure: { task, message: describeApiError(cause, fallback) } });
    }
  };
  return { state, run };
}

function ReviewBoard({
  detail,
  threadId,
  screenshots,
  pointAndPrompt,
  onFixFindings,
  onReviewStarted,
}: ReviewTabActions & { readonly threadId: ThreadId; readonly detail: ReviewDetail }) {
  const { review } = detail;
  const store = useReviewStore();
  const proof = useReviewProof(review.id);
  const verdicts = useCaptainHunkVerdicts(threadId);
  const { state, run } = useTabTask();

  return (
    <CaptainDiffReviewView
      detail={detail}
      proof={proof}
      verdicts={verdicts.state}
      threadId={threadId}
      screenshots={screenshots}
      pointAndPrompt={pointAndPrompt}
      task={state}
      onRerun={() =>
        void run({ kind: "rerun" }, "Could not start the review.", async () => {
          const started = await store.rerun(review.id, review.mode);
          onReviewStarted?.(started.id);
        })
      }
      onRunProof={() =>
        void run({ kind: "proof" }, "Could not run the proof.", () => store.runProof(review.id))
      }
      onFixAll={(findings) =>
        void run({ kind: "fix-all" }, "Could not reach the agent.", () => onFixFindings(findings))
      }
      onFix={(finding) =>
        void run({ kind: "fix", findingId: finding.id }, "Could not reach the agent.", () =>
          onFixFindings([finding]),
        )
      }
      onDismiss={(finding) =>
        void run({ kind: "dismiss", findingId: finding.id }, "Could not dismiss this.", () =>
          store.updateFinding(review.id, finding.id, { state: "dismissed" }),
        )
      }
      onSaveVerdict={verdicts.save}
      onDeleteVerdict={verdicts.remove}
    />
  );
}
