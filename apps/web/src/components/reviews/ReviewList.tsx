import { Zap as ZapIcon } from "@mynaui/icons-react";
import type { ReviewSummary } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { type KeyboardEvent, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { OutcomeIcon, SeverityCounts, TargetMark } from "./ReviewBadges.tsx";
import { isReviewActive, MODE_LABEL, triggerLabel } from "./reviewModel.ts";

const ROW_STEPS: Record<string, (index: number, last: number) => number> = {
  ArrowDown: (index, last) => Math.min(index + 1, last),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_index, last) => last,
};

const moveRowFocus = (event: KeyboardEvent<HTMLElement>) => {
  const step = ROW_STEPS[event.key];
  const target = event.target;
  if (step === undefined || !(target instanceof HTMLElement) || !("pullRow" in target.dataset)) {
    return;
  }

  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-pull-row]")];
  event.preventDefault();
  rows[step(rows.indexOf(target), rows.length - 1)]?.focus();
};

function AutoMark({ label }: { readonly label: string }) {
  return (
    <Tooltip content={label}>
      <span className="inline-flex shrink-0 items-center gap-0.5">
        <Icon icon={ZapIcon} className="size-3.5" />
        Auto
      </span>
    </Tooltip>
  );
}

function ReviewRow({
  review,
  selected,
  tabStop,
  onFocus,
}: {
  readonly review: ReviewSummary;
  readonly selected: boolean;
  readonly tabStop: boolean;
  readonly onFocus: () => void;
}) {
  const trigger = triggerLabel(review.trigger);

  return (
    <li>
      <Link
        to="/reviews"
        search={{ review: review.id }}
        replace
        data-pull-row=""
        data-pull-key={review.id}
        tabIndex={tabStop ? 0 : -1}
        onFocus={onFocus}
        onClick={(event) => event.currentTarget.focus()}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex items-start gap-2.5 rounded-row px-2.5 py-2 outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
          selected ? "bg-selected" : "hover:bg-(--wash)",
        )}
      >
        <span className="grid h-5 shrink-0 place-items-center">
          <OutcomeIcon review={review} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body leading-5 text-fg">{review.title}</span>
          <span className="flex min-w-0 items-center gap-3 text-meta leading-4 text-fg-muted">
            <span className="max-w-[45%] shrink-0 truncate">{review.projectName}</span>
            <TargetMark target={review.target} />
            <span className="shrink-0">{MODE_LABEL[review.mode]}</span>
            {trigger !== null && <AutoMark label={trigger} />}
          </span>
        </span>
        <span className="flex h-5 shrink-0 items-center gap-2.5">
          {!isReviewActive(review) && <SeverityCounts counts={review.findingCounts} />}
          <span className="w-7 text-right text-meta text-fg-muted tabular-nums">
            {formatRelativeAge(review.createdAt)}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function ReviewList({
  reviews,
  selectedId,
}: {
  readonly reviews: ReadonlyArray<ReviewSummary>;
  readonly selectedId: string | null;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const has = (id: string | null) => id !== null && reviews.some((review) => review.id === id);
  const tabStopId = [focusedId, selectedId].find(has) ?? reviews[0]?.id ?? null;

  return (
    <ul
      aria-label="Reviews"
      className="flex flex-col gap-px px-2 pt-1 pb-3"
      onKeyDown={moveRowFocus}
    >
      {reviews.map((review) => (
        <ReviewRow
          key={review.id}
          review={review}
          selected={review.id === selectedId}
          tabStop={review.id === tabStopId}
          onFocus={() => setFocusedId(review.id)}
        />
      ))}
    </ul>
  );
}
