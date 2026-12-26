import {
  ArrowLeft as ArrowLeftIcon,
  ArrowRight as ArrowRightIcon,
  ExternalLink as ExternalLinkIcon,
  Eye as EyeIcon,
  Message as MessageIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { PrWatch, PullRequest, Thread } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { ReviewPullRequestButton } from "@/components/reviews/ReviewPullRequestButton.tsx";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PullChecksSection } from "./PullChecksSection.tsx";
import { PullCommentsSection } from "./PullCommentsSection.tsx";
import { PullMergeCard } from "./PullMergeCard.tsx";
import type { PullRequestEntry } from "./pullRequestGroups.ts";
import { repoNumberLabel } from "./pullRequestSearch.ts";
import { usePrActivity } from "./usePrActivity.ts";

const FORGE_NAME = { github: "GitHub", gitlab: "GitLab" } as const;

function BranchPill({ pull }: { readonly pull: PullRequest }) {
  return (
    <span
      title={`${pull.headBranch} → ${pull.baseBranch}`}
      className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control bg-raised px-2 font-mono text-meta text-fg-secondary"
    >
      <span className="min-w-0 truncate">{pull.headBranch}</span>
      <Icon icon={ArrowRightIcon} className="size-3.5 shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate">{pull.baseBranch}</span>
    </span>
  );
}

function DiffStats({ pull }: { readonly pull: PullRequest }) {
  if (pull.status.kind === "unknown") return null;
  return (
    <span className="font-mono text-meta tabular-nums">
      <span className="text-(--diff-add-fg)">+{pull.status.additions.toLocaleString()}</span>{" "}
      <span className="text-(--diff-remove-fg)">−{pull.status.deletions.toLocaleString()}</span>
    </span>
  );
}

export function PullRequestDetail({
  entry,
  thread,
  watch,
  watchThread,
  showBack,
}: {
  readonly entry: PullRequestEntry;
  readonly thread: Thread | undefined;
  readonly watch: PrWatch | undefined;
  readonly watchThread: Thread | undefined;
  readonly showBack: boolean;
}) {
  const { pull } = entry;
  const activity = usePrActivity(entry);
  const linked = thread ?? watchThread;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-6 md:pr-[calc(0.5rem+var(--desktop-controls-inset))]">
        {showBack && (
          <Link
            to="/pulls"
            replace
            tabIndex={0}
            data-pull-back=""
            aria-label="Pull requests"
            className={buttonClass("ghost", "icon", "-ml-2 mr-1 shrink-0 text-fg-secondary")}
          >
            <Icon icon={ArrowLeftIcon} />
            <span className="sr-only">Pull requests</span>
          </Link>
        )}
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted tabular-nums">
          {repoNumberLabel(entry)}
        </span>
        {watch !== undefined && (
          <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control bg-raised px-2.5 text-label font-medium text-fg">
            <Icon icon={EyeIcon} className="size-4 text-fg-secondary" />
            Watching
          </span>
        )}
        <ReviewPullRequestButton entry={entry} />
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Open on ${FORGE_NAME[entry.forge]}`}
          onClick={() => openExternalUrl(entry.pull.url)}
        >
          <Icon icon={ExternalLinkIcon} />
        </Button>
        {!showBack && (
          <Link
            to="/pulls"
            replace
            tabIndex={0}
            aria-label="Close pull request details"
            className={buttonClass("ghost", "icon", "shrink-0 text-fg-muted")}
          >
            <Icon icon={XIcon} />
          </Link>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-10">
        <article
          aria-labelledby="pull-detail-title"
          className="mx-auto flex w-full max-w-[42.5rem] min-w-0 flex-col gap-6"
        >
          <div>
            <h2
              id="pull-detail-title"
              className="text-[1.375rem] leading-[1.875rem] font-medium tracking-[-0.016em] text-pretty wrap-anywhere text-fg"
            >
              {pull.title}
            </h2>
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label text-fg-secondary">
              {pull.author !== null && <span className="font-medium text-fg">{pull.author}</span>}
              <BranchPill pull={pull} />
              <DiffStats pull={pull} />
              {linked !== undefined && (
                <Link
                  to="/threads/$threadId"
                  params={{ threadId: linked.id }}
                  tabIndex={0}
                  className="-mx-2 inline-flex h-8 max-w-full items-center gap-1.5 rounded-control px-2 text-label text-fg-secondary outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
                >
                  <Icon icon={MessageIcon} className="size-4 shrink-0 text-fg-muted" />
                  <span className="sr-only">
                    {thread !== undefined ? "Opened from " : "Watched from "}
                  </span>
                  <span className="truncate">{linked.title}</span>
                </Link>
              )}
            </div>
          </div>

          {activity.state.kind !== "error" && (
            <PullMergeCard
              entry={entry}
              facts={activity.state.kind === "ready" ? activity.state.activity.merge : null}
              onMerged={activity.retry}
            />
          )}

          <PullChecksSection entry={entry} state={activity.state} onRetry={activity.retry} />

          {activity.state.kind === "ready" && (
            <PullCommentsSection comments={activity.state.activity.comments} />
          )}
        </article>
      </div>
    </div>
  );
}
