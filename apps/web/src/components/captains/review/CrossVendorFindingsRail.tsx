import {
  DangerCircle as DangerCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  InfoCircle as InfoCircleIcon,
  MinusCircle as MinusCircleIcon,
} from "@mynaui/icons-react";
import type { ReviewFinding, ReviewSeverity } from "@scuttle/contracts";
import { useState } from "react";
import { splitPath } from "@/components/reviews/reviewDiff.ts";
import { findingLocation, SEVERITY_LABEL } from "@/components/reviews/reviewModel.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import {
  agreementLabel,
  backsFinding,
  FINDING_LIMIT,
  type FindingReviewer,
  reviewerNames,
  sortedFindings,
} from "./findingVotes.ts";

const SEVERITY_MARK: Record<ReviewSeverity, { readonly icon: UiIcon; readonly tone: string }> = {
  high: { icon: DangerTriangleIcon, tone: "text-danger" },
  medium: { icon: DangerCircleIcon, tone: "text-priority-high" },
  low: { icon: MinusCircleIcon, tone: "text-fg-muted" },
  info: { icon: InfoCircleIcon, tone: "text-fg-muted" },
};

const LOGO = "size-[0.8125rem]";

function Votes({
  finding,
  reviewers,
}: {
  readonly finding: ReviewFinding;
  readonly reviewers: ReadonlyArray<FindingReviewer>;
}) {
  const label = agreementLabel(finding, reviewers);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex shrink-0 items-center gap-[0.3125rem]"
    >
      {reviewers.map((reviewer) => {
        const voted = backsFinding(finding, reviewer);
        return (
          <span
            key={reviewer.vendor}
            aria-hidden
            data-vote={voted}
            className={cn("flex", !voted && "opacity-28 grayscale")}
          >
            <BrandLogo brand={reviewer.brand} className={LOGO} />
          </span>
        );
      })}
    </span>
  );
}

function FindingRow({
  finding,
  reviewers,
  selected,
  pending,
  locked,
  error,
  onSelect,
  onFix,
  onDismiss,
}: {
  readonly finding: ReviewFinding;
  readonly reviewers: ReadonlyArray<FindingReviewer>;
  readonly selected: boolean;
  readonly pending: boolean;
  readonly locked: boolean;
  readonly error: string | null;
  readonly onSelect: () => void;
  readonly onFix: () => void;
  readonly onDismiss: () => void;
}) {
  const { icon, tone } = SEVERITY_MARK[finding.severity];
  const location = findingLocation(finding);

  return (
    <li
      data-finding={finding.id}
      aria-busy={pending || undefined}
      className={cn(
        "rounded-option transition-colors duration-(--dur-hover) ease-hover",
        selected ? "bg-selected" : "hover:bg-(--wash)",
      )}
    >
      <button
        type="button"
        tabIndex={0}
        aria-current={selected || undefined}
        onClick={onSelect}
        className={cn(
          "flex w-full cursor-pointer flex-col gap-1.5 rounded-option px-2.5 pt-[0.5625rem] text-left outline-none focus-visible:shadow-focus",
          selected ? "pb-1" : "pb-2.5",
        )}
      >
        <span className="line-clamp-2 text-label text-pretty wrap-anywhere text-fg">
          {finding.title}
        </span>
        <span className="flex w-full min-w-0 items-center gap-[0.4375rem]">
          <Icon icon={icon} strokeWidth={2} className={cn("size-3.5 shrink-0", tone)} />
          <span className="text-meta text-fg-secondary">{SEVERITY_LABEL[finding.severity]}</span>
          <span
            title={location}
            className={cn(
              "min-w-0 flex-1 truncate font-mono text-micro",
              selected ? "text-fg-muted" : "text-fg-faint",
            )}
          >
            {splitPath(location).name}
          </span>
          {finding.adjudication !== undefined && reviewers.length > 0 && (
            <Votes finding={finding} reviewers={reviewers} />
          )}
        </span>
      </button>
      {selected && (
        <div className="flex gap-1.5 px-2.5 pt-1.5 pb-2.5">
          <Button
            size="sm"
            className="px-2 font-medium"
            disabled={locked}
            focusableWhenDisabled
            onClick={onFix}
          >
            Fix
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="px-2 font-medium"
            disabled={locked}
            focusableWhenDisabled
            onClick={onDismiss}
          >
            Dismiss
          </Button>
        </div>
      )}
      {selected && error !== null && (
        <p role="alert" className="px-2.5 pb-2.5 text-label text-pretty text-danger">
          {error}
        </p>
      )}
    </li>
  );
}

export interface CrossVendorFindingsRailProps {
  readonly findings: ReadonlyArray<ReviewFinding>;
  /** Fixes the order of the logos in every row. */
  readonly reviewers: ReadonlyArray<FindingReviewer>;
  readonly selectedId: string | null;
  /** The finding being fixed or dismissed. */
  readonly pendingId?: string | null;
  readonly locked?: boolean;
  readonly error?: string | null;
  readonly emptyLabel?: string;
  /** Selecting the selected finding again scrolls back to its line. */
  readonly onSelect: (finding: ReviewFinding) => void;
  readonly onFix: (finding: ReviewFinding) => void;
  readonly onDismiss: (finding: ReviewFinding) => void;
}

export function CrossVendorFindingsRail({
  findings,
  reviewers,
  selectedId,
  pendingId = null,
  locked = false,
  error = null,
  emptyLabel = "No findings",
  onSelect,
  onFix,
  onDismiss,
}: CrossVendorFindingsRailProps) {
  const [showAll, setShowAll] = useState(false);
  const sorted = sortedFindings(findings, reviewers);
  const shown = showAll ? sorted : sorted.slice(0, FINDING_LIMIT);

  return (
    <aside
      aria-label="Findings"
      className="flex w-full shrink-0 flex-col gap-0.5 @2xl:min-h-0 @2xl:w-68"
    >
      <div className="flex h-[1.875rem] shrink-0 items-center gap-1.5 px-2.5 text-label">
        <h3 className="font-semibold text-fg">Findings</h3>
        <span className="flex-1 text-fg-faint tabular-nums">{sorted.length}</span>
        {reviewers.length > 0 && (
          <span
            role="img"
            aria-label={`Reviewed by ${reviewerNames(reviewers)}`}
            title={reviewerNames(reviewers)}
            className="flex items-center gap-1.5"
          >
            {reviewers.map((reviewer) => (
              <span key={reviewer.vendor} aria-hidden className="flex">
                <BrandLogo brand={reviewer.brand} className={LOGO} />
              </span>
            ))}
          </span>
        )}
      </div>
      {sorted.length === 0 ? (
        <p className="px-2.5 py-[0.5625rem] text-label text-fg-muted">{emptyLabel}</p>
      ) : (
        <ul className="flex flex-col gap-0.5 @2xl:min-h-0 @2xl:overflow-y-auto @2xl:overscroll-contain @2xl:pb-3.5">
          {shown.map((finding) => (
            <FindingRow
              key={finding.id}
              finding={finding}
              reviewers={reviewers}
              selected={finding.id === selectedId}
              pending={finding.id === pendingId}
              locked={locked}
              error={error}
              onSelect={() => onSelect(finding)}
              onFix={() => onFix(finding)}
              onDismiss={() => onDismiss(finding)}
            />
          ))}
          {shown.length < sorted.length && (
            <li className="px-0.5 pt-1">
              <Button variant="ghost" size="sm" className="px-2" onClick={() => setShowAll(true)}>
                Show all
              </Button>
            </li>
          )}
        </ul>
      )}
    </aside>
  );
}
