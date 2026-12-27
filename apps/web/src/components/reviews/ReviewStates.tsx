import { DangerTriangle as DangerTriangleIcon } from "@mynaui/icons-react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PixelArtBoard, type PixelSymbol } from "@/components/ui/PixelArtEmpty.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import type { ReviewFilter } from "./reviewModel.ts";

const REVIEW_SYMBOL: PixelSymbol = [
  "...#####.....",
  ".###...###...",
  ".#.......#...",
  "##.....#.##..",
  "#.....##..#..",
  "#.#..##...#..",
  "#.####....#..",
  "##.##....##..",
  ".#.......#...",
  ".###...####..",
  "...#####.###.",
  "..........###",
  "...........##",
];

const SAMPLE_ROWS = [
  "Keep thread panels steady across tab switches",
  "Stream review comments into the thread",
  "Rename a thread from the sidebar menu",
  "Redesign the composer as a recessed well",
];

export function ReviewListSkeleton() {
  return (
    <Skeleton loading label="Loading reviews">
      <div className="flex flex-col gap-px px-2 py-1">
        <SkulletSampleMarker />
        {SAMPLE_ROWS.map((title) => (
          <div key={title} className="flex items-start gap-2.5 px-2.5 py-2">
            <span skullet-block="" className="mt-0.5 size-4 shrink-0 rounded-full" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-body leading-5">{title}</span>
              <span className="text-meta leading-4">scuttle #175 Flash</span>
            </span>
            <span className="text-meta">2h</span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

export function LoadFailure({
  title,
  message,
  onRetry,
}: {
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Icon icon={DangerTriangleIcon} className="size-5 text-fg-muted" />
      <p className="text-body font-medium text-fg">{title}</p>
      <p className="max-w-96 text-label text-pretty wrap-anywhere text-fg-muted">
        <InlineCodeText text={message} />
      </p>
      <Button className="mt-2" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

const FILTERED_TITLE: Record<ReviewFilter, string> = {
  all: "No matches",
  running: "Nothing running",
  findings: "No reviews with findings",
  clean: "No clean reviews",
};

export function ReviewsFilteredEmpty({ tab }: { readonly tab: ReviewFilter }) {
  return <p className="px-6 py-16 text-center text-body text-fg-muted">{FILTERED_TITLE[tab]}</p>;
}

export function ReviewsEmpty({
  autoReviewOn,
  onReviewUncommitted,
  onReviewPull,
  onTurnOn,
}: {
  /** Null until the settings load, so the offer never flashes for someone who has it on. */
  readonly autoReviewOn: boolean | null;
  readonly onReviewUncommitted: (opener: HTMLElement) => void;
  readonly onReviewPull: (opener: HTMLElement) => void;
  readonly onTurnOn: () => void;
}) {
  return (
    <div className="flex flex-col items-center px-6 pt-12 pb-16 text-center">
      <PixelArtBoard symbol={REVIEW_SYMBOL} />
      <h2 className="mt-5 text-[1.25rem] leading-7 font-medium tracking-[-0.014em] text-balance text-fg">
        Start your first review
      </h2>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button onClick={(event) => onReviewUncommitted(event.currentTarget)}>
          Review uncommitted changes
        </Button>
        <Button onClick={(event) => onReviewPull(event.currentTarget)}>Review a PR</Button>
        {autoReviewOn === false && <Button onClick={onTurnOn}>Turn Auto-Review On</Button>}
      </div>
    </div>
  );
}
