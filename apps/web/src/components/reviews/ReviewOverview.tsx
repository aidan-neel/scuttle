import type { ReviewDetail, ReviewFinding, ReviewSummary } from "@scuttle/contracts";
import { CheckCircle as CheckCircleIcon } from "@mynaui/icons-react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { FindingsList } from "./FindingsList.tsx";
import { isReviewActive, reviewOutcome } from "./reviewModel.ts";
import { ReviewMetricsStrip } from "./ReviewMetricsStrip.tsx";
import { ReviewPipeline } from "./ReviewPipeline.tsx";
import { ReviewProofCard } from "./ReviewProofCard.tsx";
import { ReviewVerdictLine } from "./ReviewVerdictLine.tsx";

function ReviewError({ review }: { readonly review: ReviewSummary }) {
  return (
    <div role="alert" className="rounded-card bg-danger/10 px-4 py-3">
      <p className="text-body font-medium text-danger">This review stopped early</p>
      <p className="mt-1 text-label text-pretty wrap-anywhere text-fg-secondary">
        <InlineCodeText text={review.error ?? "Rerun it to try again."} />
      </p>
    </div>
  );
}

export function ReviewOverview({
  detail,
  focusedId,
  onOpenLocation,
}: {
  readonly detail: ReviewDetail;
  readonly focusedId: string | null;
  readonly onOpenLocation: (finding: ReviewFinding) => void;
}) {
  const { review, findings, diffFiles } = detail;
  const active = isReviewActive(review);
  const outcome = reviewOutcome(review);
  const nothingFound = outcome === "clean" && findings.length === 0;

  return (
    <div className="flex w-full max-w-[52rem] flex-col gap-6 px-6 pt-3 pb-10">
      {active && <ReviewPipeline review={review} />}
      {outcome === "error" && <ReviewError review={review} />}
      {!active && <ReviewVerdictLine review={review} />}
      {review.summary !== undefined && (
        <section aria-label="Summary" className="text-body">
          <MarkdownView content={review.summary} />
        </section>
      )}
      {review.instructions !== undefined && (
        <p className="text-label text-pretty wrap-anywhere text-fg-muted">
          <span className="font-medium text-fg-secondary">Focus:</span> {review.instructions}
        </p>
      )}
      <ReviewProofCard key={review.id} reviewId={review.id} />
      {nothingFound && (
        <p className="flex items-center justify-center gap-2 py-8 text-body text-fg-secondary">
          <Icon icon={CheckCircleIcon} className="size-4 text-success" />
          No findings
        </p>
      )}
      {findings.length > 0 && (
        <FindingsList
          findings={findings}
          diffFiles={diffFiles}
          focusedId={focusedId}
          onOpenLocation={onOpenLocation}
        />
      )}
      <ReviewMetricsStrip metrics={review.metrics} running={active} />
    </div>
  );
}
