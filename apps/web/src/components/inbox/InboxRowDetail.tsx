import type { RunBudgetPause } from "@scuttle/contracts";
import { statusSummary } from "@/components/pulls/pullRequestGroups.ts";
import { repoName } from "@/components/pulls/pullRequestSearch.ts";
import { severityCountsLabel, targetTitle } from "@/components/reviews/reviewModel.ts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";
import { cn } from "@/lib/utils.ts";
import { type RiskTier, RISK_LABEL } from "./commandRisk.ts";
import type { InboxItem, PullItem } from "./inboxModel.ts";

const RISK_TONE: Record<RiskTier, string> = {
  low: "text-fg-muted",
  medium: "text-attention",
  high: "text-danger",
};

const NOTE = "mt-0.5 text-label break-words text-fg-muted";

const capLabel = ({ cap, used, limit }: RunBudgetPause): string => {
  switch (cap) {
    case "spend":
      return `Spent ${formatUsd(used)} of ${formatUsd(limit)}`;
    case "turns":
      return `Used ${used} of ${limit} turns`;
    case "review_rounds":
      return `Used ${used} of ${limit} review rounds`;
  }
};

const PULL_TONE: Record<PullItem["readiness"], string> = {
  mergeable: "text-fg-muted",
  fixes: "text-danger",
  review: "text-attention",
};

/** What a verdict is about: the exact command, the change's state, or the failure itself. */
export function InboxRowDetail({
  item,
  full,
}: {
  readonly item: InboxItem;
  /** The active row shows its command in full, so a key never approves hidden text. */
  readonly full: boolean;
}) {
  switch (item.kind) {
    case "approval": {
      const command = item.approval.command?.trim() ?? "";
      const description = item.approval.description?.trim() ?? "";
      return (
        <>
          {command.length > 0 ? (
            <code
              data-inbox-command=""
              title={full ? undefined : command}
              className={cn(
                "mt-1 block font-mono text-[0.75rem] leading-[1.125rem] text-fg-secondary",
                full
                  ? "max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]"
                  : "truncate",
              )}
            >
              {command}
            </code>
          ) : (
            description.length > 0 && (
              <p
                className={cn(
                  NOTE,
                  "whitespace-pre-line",
                  full ? "max-h-60 overflow-auto" : "line-clamp-2",
                )}
              >
                {description}
              </p>
            )
          )}
          <p className={cn("mt-0.5 text-label", RISK_TONE[item.risk])}>{RISK_LABEL[item.risk]}</p>
        </>
      );
    }
    case "pull": {
      const { pull } = item.entry;
      return (
        <p className={cn(NOTE, "flex min-w-0 gap-2")}>
          <span className="shrink-0">
            {repoName(item.entry)} #{pull.number}
          </span>
          {pull.status.kind === "known" && (
            <span data-inbox-diff="" className="shrink-0 tabular-nums">
              <span className="text-success">+{pull.status.additions}</span>{" "}
              <span className="text-danger">−{pull.status.deletions}</span>
            </span>
          )}
          <span className={cn("truncate", PULL_TONE[item.readiness])}>{statusSummary(pull)}</span>
        </p>
      );
    }
    case "review": {
      const files = item.review.metrics.filesReviewed;
      return (
        <p className={cn(NOTE, "flex min-w-0 gap-2")}>
          <span className="shrink-0 text-attention">
            {severityCountsLabel(item.review.findingCounts)}
          </span>
          <span className="shrink-0">{files === 1 ? "1 file" : `${files} files`}</span>
          <span className="truncate">{targetTitle(item.review.target)}</span>
        </p>
      );
    }
    case "failed":
      return item.message.length === 0 ? null : (
        <p className={cn(NOTE, "text-danger/90", full ? "max-h-40 overflow-auto" : "line-clamp-2")}>
          {item.message}
        </p>
      );
    case "budget":
      return <p className={cn(NOTE, "tabular-nums")}>{capLabel(item.pause.budget)}</p>;
    case "issue": {
      const text = item.issue.description.trim();
      return text.length === 0 ? null : (
        <p className={cn(NOTE, full ? "line-clamp-6 whitespace-pre-line" : "line-clamp-1")}>
          {text}
        </p>
      );
    }
    case "question":
    case "unread":
      return null;
  }
}
