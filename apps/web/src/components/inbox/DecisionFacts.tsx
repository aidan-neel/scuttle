import type { PullRequest, ReviewSummary, RunBudgetPause, RunCapKind } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { statusSummary } from "@/components/pulls/pullRequestGroups.ts";
import { severityCountsLabel, targetTitle } from "@/components/reviews/reviewModel.ts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { cn } from "@/lib/utils.ts";
import type { InboxItem, PullItem } from "./inboxModel.ts";

function Facts({ children }: { readonly children: ReactNode }) {
  return <dl className="flex flex-col gap-2 text-label">{children}</dl>;
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-4">
      <dt className="w-24 shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 flex-1 truncate text-fg-secondary tabular-nums">{children}</dd>
    </div>
  );
}

const PULL_TONE: Record<PullItem["readiness"], string> = {
  mergeable: "text-success",
  fixes: "text-danger",
  review: "text-attention",
};

const REVIEW_LABEL: Partial<
  Record<Extract<PullRequest["status"], { kind: "known" }>["review"], string>
> = {
  approved: "Approved",
  "changes-requested": "Changes requested",
  "review-required": "Required",
};

function PullFacts({ item }: { readonly item: PullItem }) {
  const { pull } = item.entry;
  const { status } = pull;
  const summary = statusSummary(pull);
  const label = status.kind === "known" ? REVIEW_LABEL[status.review] : undefined;
  const review = label !== undefined && summary.endsWith(label) ? undefined : label;

  return (
    <Facts>
      <Fact label="Status">
        <span className={PULL_TONE[item.readiness]}>{summary}</span>
      </Fact>
      {status.kind === "known" && (
        <Fact label="Changes">
          <span data-decision-diff="">
            {status.changedFiles === 1 ? "1 file" : `${status.changedFiles} files`}{" "}
            <span className="ml-1.5 text-success">+{status.additions}</span>{" "}
            <span className="text-danger">−{status.deletions}</span>
          </span>
        </Fact>
      )}
      {review !== undefined && <Fact label="Review">{review}</Fact>}
      <Fact label="Branch">
        {pull.headBranch} into {pull.baseBranch}
      </Fact>
      {pull.author !== null && <Fact label="Author">{pull.author}</Fact>}
    </Facts>
  );
}

function ReviewFacts({ review }: { readonly review: ReviewSummary }) {
  const files = review.metrics.filesReviewed;
  return (
    <Facts>
      <Fact label="Findings">
        <span className="text-attention">{severityCountsLabel(review.findingCounts)}</span>
      </Fact>
      <Fact label="Reviewed">{files === 1 ? "1 file" : `${files} files`}</Fact>
      <Fact label="Change">{targetTitle(review.target)}</Fact>
    </Facts>
  );
}

function BudgetFacts({ budget }: { readonly budget: RunBudgetPause }) {
  const { usage, caps } = budget;
  const rows: ReadonlyArray<{ cap: RunCapKind; label: string; used: string; limit: string }> = [
    {
      cap: "spend",
      label: "Spend",
      used: formatUsd(usage.spendUsd),
      limit: formatUsd(caps.maxSpendUsd),
    },
    { cap: "turns", label: "Turns", used: `${usage.turns}`, limit: `${caps.maxTurns}` },
    {
      cap: "review_rounds",
      label: "Review rounds",
      used: `${usage.reviewRounds}`,
      limit: `${caps.maxReviewRounds}`,
    },
  ];

  return (
    <Facts>
      {rows.map(({ cap, label, used, limit }) => (
        <Fact key={cap} label={label}>
          <span className={cn(cap === budget.cap && "text-attention")}>
            {used} of {limit}
          </span>
        </Fact>
      ))}
    </Facts>
  );
}

function Prose({ content }: { readonly content: string }) {
  return (
    <div data-decision-prose="" className="text-body text-fg-secondary">
      <MarkdownView content={content} />
    </div>
  );
}

/** What a verdict is about: the exact command, the state of the change, or the failure itself. */
export function DecisionFacts({ item }: { readonly item: InboxItem }) {
  switch (item.kind) {
    case "approval": {
      const command = item.approval.command?.trim() ?? "";
      const description = item.approval.description?.trim() ?? "";
      return (
        <>
          {command.length > 0 && (
            <pre
              data-decision-command=""
              className="max-h-56 overflow-auto rounded-card bg-fg/4 shadow-raised px-3.5 py-3 font-mono text-[0.8125rem] leading-5 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]"
            >
              {command}
            </pre>
          )}
          {description.length > 0 && description !== command && <Prose content={description} />}
        </>
      );
    }
    case "issue": {
      const description = item.issue.description.trim();
      return description.length === 0 ? null : <Prose content={description} />;
    }
    case "failed":
      return item.message.length === 0 ? null : (
        <p className="text-body whitespace-pre-wrap text-danger [overflow-wrap:anywhere]">
          {item.message}
        </p>
      );
    case "pull":
      return <PullFacts item={item} />;
    case "review":
      return <ReviewFacts review={item.review} />;
    case "budget":
      return <BudgetFacts budget={item.pause.budget} />;
    case "unread":
      return <p className="text-body text-fg-muted">Open the thread to see what it needs.</p>;
    case "question":
      return null;
  }
}
