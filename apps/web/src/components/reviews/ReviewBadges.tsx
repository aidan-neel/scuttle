import {
  Ban as BanIcon,
  CheckCircle as CheckCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  FileText as FileTextIcon,
  GitBranch as GitBranchIcon,
  GitPullRequest as GitPullRequestIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import type { ReviewSeverity, ReviewSummary, ReviewTarget } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import {
  OUTCOME_LABEL,
  reviewOutcome,
  type ReviewOutcome,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  severityCountsLabel,
  targetLabel,
  targetTitle,
} from "./reviewModel.ts";

const SEVERITY_TONE: Record<ReviewSeverity, string> = {
  high: "bg-danger/14 text-danger",
  medium: "bg-warning/14 text-warning",
  low: "bg-input/14 text-input",
  info: "bg-fg/8 text-fg-secondary",
};

const SEVERITY_BASE =
  "inline-flex h-5 shrink-0 items-center justify-center rounded-chip text-meta font-medium tabular-nums";

export function SeverityPill({ severity }: { readonly severity: ReviewSeverity }) {
  return (
    <span className={cn(SEVERITY_BASE, "px-1.5", SEVERITY_TONE[severity])}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

/** One tinted count per severity that has findings. Info shows only when nothing else does. */
export function SeverityCounts({ counts }: { readonly counts: ReviewSummary["findingCounts"] }) {
  const present = SEVERITY_ORDER.filter((severity) => counts[severity] > 0);
  const shown = present.filter((severity) => severity !== "info" || present.length === 1);
  if (shown.length === 0) return null;

  return (
    <Tooltip content={severityCountsLabel(counts)}>
      <span className="flex shrink-0 items-center gap-1">
        <span className="sr-only">{severityCountsLabel(counts)}</span>
        {shown.map((severity) => (
          <span
            key={severity}
            aria-hidden
            className={cn(SEVERITY_BASE, "min-w-5 px-1", SEVERITY_TONE[severity])}
          >
            {counts[severity]}
          </span>
        ))}
      </span>
    </Tooltip>
  );
}

const OUTCOME_ICON: Record<
  Exclude<ReviewOutcome, "running">,
  { readonly icon: UiIcon; readonly tone: string }
> = {
  findings: { icon: DangerTriangleIcon, tone: "text-fg-secondary" },
  clean: { icon: CheckCircleIcon, tone: "text-success" },
  error: { icon: XCircleIcon, tone: "text-danger" },
  cancelled: { icon: BanIcon, tone: "text-fg-faint" },
};

const findingsTone = (counts: ReviewSummary["findingCounts"]): string => {
  if (counts.high > 0) return "text-danger";
  return counts.medium > 0 ? "text-warning" : "text-fg-muted";
};

export function OutcomeIcon({ review }: { readonly review: ReviewSummary }) {
  const outcome = reviewOutcome(review);
  if (outcome === "running") {
    return <DotSpinner variant="working" label="Running" className="size-4 text-fg-secondary" />;
  }
  const { icon, tone } = OUTCOME_ICON[outcome];
  return (
    <Icon
      icon={icon}
      label={OUTCOME_LABEL[outcome]}
      className={cn(
        "size-4 shrink-0",
        outcome === "findings" ? findingsTone(review.findingCounts) : tone,
      )}
    />
  );
}

const TARGET_ICON: Record<ReviewTarget["kind"], UiIcon> = {
  pull_request: GitPullRequestIcon,
  branch: GitBranchIcon,
  uncommitted: FileTextIcon,
};

export function TargetMark({ target }: { readonly target: ReviewTarget }) {
  return (
    <span title={targetTitle(target)} className="inline-flex min-w-0 items-center gap-1">
      <Icon icon={TARGET_ICON[target.kind]} className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate tabular-nums">{targetLabel(target)}</span>
    </span>
  );
}

export function Tag({
  children,
  tone = "neutral",
}: {
  readonly children: ReactNode;
  readonly tone?: "neutral" | "success" | "danger";
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-chip px-1.5 text-meta font-medium",
        tone === "neutral" && "bg-fg/8 text-fg-secondary",
        tone === "success" && "bg-success/14 text-success",
        tone === "danger" && "bg-danger/14 text-danger",
      )}
    >
      {children}
    </span>
  );
}
