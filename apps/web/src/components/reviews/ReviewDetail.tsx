import type { ReviewFinding, ReviewSummary } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Skeleton } from "skullet/react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { buttonClass } from "@/components/ui/Button.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { useHunkVerdicts } from "@/components/supervision/useHunkVerdicts.ts";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { modelLabel } from "@/lib/modelName.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { TargetMark } from "./ReviewBadges.tsx";
import { ReviewChat } from "./ReviewChat.tsx";
import { ReviewDetailHeader } from "./ReviewDetailHeader.tsx";
import type { DiffOrder } from "./diffChapters.ts";
import { ReviewDiffView } from "./ReviewDiffView.tsx";
import { isReviewActive, MODE_LABEL, triggerLabel } from "./reviewModel.ts";
import { ReviewOverview } from "./ReviewOverview.tsx";
import { LoadFailure } from "./ReviewStates.tsx";
import { reviewThread } from "./reviewThread.ts";
import { HairlineTabs } from "@/components/ui/HairlineTabs.tsx";
import { useReviewChat } from "./useReviewChat.ts";
import { useReviewDetail } from "./useReviews.ts";

type DetailTab = "overview" | "diff" | "chat";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "diff", label: "Diff" },
  { id: "chat", label: "Chat" },
] as const;

const TARGET_CHIP =
  "inline-flex h-7 max-w-full min-w-0 items-center rounded-control bg-fg/8 px-2 text-label text-fg-secondary";

function ReviewMeta({ review }: { readonly review: ReviewSummary }) {
  const providers = useWorkspaceSelector((state) => state.providers);
  const { target, modelSelection } = review;
  const trigger = triggerLabel(review.trigger);
  const effort = modelSelection?.effort;

  return (
    <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label text-fg-secondary">
      {target.kind === "pull_request" ? (
        <button
          type="button"
          tabIndex={0}
          aria-label={`Open pull request #${target.prNumber}`}
          onClick={() => openExternalUrl(target.url)}
          className={`${TARGET_CHIP} cursor-pointer outline-none transition-colors duration-(--dur-hover) hover:bg-fg/12 hover:text-fg focus-visible:shadow-focus`}
        >
          <TargetMark target={target} />
        </button>
      ) : (
        <span className={TARGET_CHIP}>
          <TargetMark target={target} />
        </span>
      )}
      <span>{MODE_LABEL[review.mode]}</span>
      <span className="min-w-0 truncate">
        {modelSelection === null ? "Default model" : modelLabel(providers, modelSelection.model)}
        {effort !== undefined && ` ${EFFORT_LABELS[effort]}`}
      </span>
      {trigger !== null && <span className="text-fg-muted">{trigger}</span>}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Skeleton loading label="Loading review">
      <div className="flex w-full max-w-[52rem] flex-col gap-6 px-6 pt-3">
        <SkulletSampleMarker />
        <p className="text-body">
          The change is close, but two paths can lose data when the connection drops during a save.
          Both are easy to reach and worth fixing before this merges.
        </p>
        <div skullet-block="" className="h-16 rounded-card" />
        <div skullet-block="" className="h-28 rounded-card" />
        <div skullet-block="" className="h-20 rounded-card" />
      </div>
    </Skeleton>
  );
}

export function ReviewDetail({
  reviewId,
  summary,
  showBack,
}: {
  readonly reviewId: string;
  /** What the list already knows, so the title shows before the detail loads. */
  readonly summary: ReviewSummary | undefined;
  readonly showBack: boolean;
}) {
  const state = useReviewDetail(reviewId);
  const chat = useReviewChat(reviewId);
  const panelId = useId();
  const [tab, setTab] = useState<DetailTab>("overview");
  const [diffOrder, setDiffOrder] = useState<DiffOrder>("chapters");
  const [linked, setLinked] = useState<ReviewFinding | null>(null);
  const review = state.kind === "ready" ? state.value.review : summary;
  const threads = useWorkspaceSelector((workspace) => workspace.threads);
  const author = review === undefined ? null : reviewThread(threads, review);
  const verdicts = useHunkVerdicts(reviewId, author?.id ?? null);

  const openTab = (next: DetailTab, finding: ReviewFinding | null) => {
    setLinked(finding);
    setTab(next);
  };

  if (review === undefined) {
    return state.kind === "error" ? (
      <div className="flex flex-col items-center">
        <LoadFailure
          title="Could not open this review"
          message={state.message}
          onRetry={state.retry}
        />
        <Link tabIndex={0} to="/reviews" replace data-pull-back="" className={buttonClass("ghost")}>
          Back to reviews
        </Link>
      </div>
    ) : (
      <DetailSkeleton />
    );
  }

  return (
    <article
      aria-labelledby={`${panelId}-title`}
      className="@container/review flex h-full min-h-0 flex-col"
    >
      <ReviewDetailHeader review={review} showBack={showBack} />
      <div className="shrink-0 px-6 pt-2 pb-3">
        <h2
          id={`${panelId}-title`}
          className="line-clamp-2 text-[1.375rem] leading-[1.875rem] font-medium tracking-[-0.016em] text-pretty wrap-anywhere text-fg"
        >
          {review.title}
        </h2>
        <ReviewMeta review={review} />
        <div className="mt-4 -ml-2.5">
          <HairlineTabs
            label="Review"
            tabs={TABS}
            value={tab}
            onChange={(next) => openTab(next, null)}
            panelId={panelId}
          />
        </div>
      </div>
      <div
        id={panelId}
        key={tab}
        role="tabpanel"
        aria-label={TABS.find((item) => item.id === tab)?.label}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto"
      >
        {state.kind === "loading" && <DetailSkeleton />}
        {state.kind === "error" && (
          <LoadFailure
            title="Could not load this review"
            message={state.message}
            onRetry={state.retry}
          />
        )}
        {state.kind === "ready" && tab === "overview" && (
          <ReviewOverview
            detail={state.value}
            focusedId={linked?.id ?? null}
            onOpenLocation={(finding) => openTab("diff", finding)}
          />
        )}
        {state.kind === "ready" && tab === "diff" && (
          <ReviewDiffView
            files={state.value.diffFiles}
            chapters={state.value.chapters ?? []}
            order={diffOrder}
            onOrderChange={setDiffOrder}
            findings={state.value.findings}
            running={isReviewActive(review)}
            target={linked}
            verdicts={verdicts}
            onOpenFinding={(finding) => openTab("overview", finding)}
          />
        )}
        {state.kind === "ready" && tab === "chat" && (
          <ReviewChat messages={state.value.messages} chat={chat} />
        )}
      </div>
    </article>
  );
}
