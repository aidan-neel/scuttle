import {
  CheckCircle as CheckCircleIcon,
  MinusCircle as MinusCircleIcon,
  QuestionCircle as QuestionCircleIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import type { ReviewSummary } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { isReviewActive } from "@/components/reviews/reviewModel.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { WorkingDots } from "../primitives/index.ts";

export type ReviewVerdictKind =
  | "needs-work"
  | "ready"
  | "reviewing"
  | "unproven"
  | "failed"
  | "cancelled";

/** `failed` is a run that broke. A finished run that found problems is `needs-work`. */
export const reviewVerdictKind = (
  review: Pick<ReviewSummary, "status" | "stage" | "verdict">,
): ReviewVerdictKind => {
  if (isReviewActive(review)) return "reviewing";
  if (review.status === "cancelled") return "cancelled";
  if (review.status === "failed" && review.stage !== "completed") return "failed";
  return review.verdict?.outcome ?? (review.status === "passed" ? "ready" : "needs-work");
};

const LABEL: Record<ReviewVerdictKind, string> = {
  "needs-work": "Needs work",
  ready: "Ready",
  reviewing: "Reviewing",
  unproven: "Unproven",
  failed: "Review failed",
  cancelled: "Cancelled",
};

const MARK: Record<
  Exclude<ReviewVerdictKind, "reviewing">,
  { readonly icon: UiIcon; readonly tone: string }
> = {
  "needs-work": { icon: XCircleIcon, tone: "text-danger" },
  ready: { icon: CheckCircleIcon, tone: "text-success" },
  unproven: { icon: QuestionCircleIcon, tone: "text-fg-muted" },
  failed: { icon: XCircleIcon, tone: "text-danger" },
  cancelled: { icon: MinusCircleIcon, tone: "text-fg-muted" },
};

function VerdictMark({ verdict }: { readonly verdict: ReviewVerdictKind }) {
  if (verdict === "reviewing") {
    return (
      <span className="grid size-5 shrink-0 place-items-center">
        <WorkingDots className="text-fg-secondary" />
      </span>
    );
  }
  const { icon, tone } = MARK[verdict];
  return <Icon icon={icon} strokeWidth={2} className={cn("size-5 shrink-0", tone)} />;
}

export interface ReviewVerdictHeaderProps {
  readonly verdict: ReviewVerdictKind;
  readonly title: string;
  readonly additions: number;
  readonly deletions: number;
  readonly fileCount: number;
  /** Findings `Fix all` would send. The button is hidden at zero. */
  readonly fixableCount: number;
  /** Something this header or the rail started is still running. */
  readonly busy?: boolean;
  readonly error?: string | null;
  /** Extra controls before `Rerun`. */
  readonly tools?: ReactNode;
  readonly onRerun: () => void;
  readonly onFixAll: () => void;
}

export function ReviewVerdictHeader({
  verdict,
  title,
  additions,
  deletions,
  fileCount,
  fixableCount,
  busy = false,
  error = null,
  tools,
  onRerun,
  onFixAll,
}: ReviewVerdictHeaderProps) {
  const reviewing = verdict === "reviewing";

  return (
    <header className="flex shrink-0 items-center gap-3 pt-1.5 pr-3.5 pb-3.5 pl-[1.125rem]">
      <div className="flex min-w-0 flex-1 flex-col gap-[0.1875rem]">
        <h2 className="flex items-center gap-[0.5625rem] text-verdict font-bold text-fg">
          <VerdictMark verdict={verdict} />
          <span role="status" className="truncate">
            {LABEL[verdict]}
          </span>
        </h2>
        <div className="flex min-w-0 items-center gap-2 pl-[1.8125rem] text-meta whitespace-nowrap tabular-nums">
          <span title={title} className="min-w-0 truncate text-label text-fg-secondary">
            {title}
          </span>
          <span className="text-(--diff-add-fg)">+{additions}</span>
          <span className="text-(--diff-remove-fg)">−{deletions}</span>
          <span className="text-fg-faint">
            {fileCount} {fileCount === 1 ? "file" : "files"}
          </span>
        </div>
        {error !== null && (
          <p role="alert" className="pl-[1.8125rem] text-label text-pretty text-danger">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {tools}
        <Button
          size="dialog"
          className="text-label font-medium"
          disabled={reviewing || busy}
          focusableWhenDisabled
          onClick={onRerun}
        >
          Rerun
        </Button>
        {fixableCount > 0 && (
          <Button
            variant="primary"
            size="dialog"
            className="text-label font-semibold"
            disabled={reviewing || busy}
            focusableWhenDisabled
            onClick={onFixAll}
          >
            Fix all
          </Button>
        )}
      </div>
    </header>
  );
}
