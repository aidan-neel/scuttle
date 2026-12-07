import {
  ArrowLeft as ArrowLeftIcon,
  ExternalLink as ExternalLinkIcon,
  GitBranch as GitBranchIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { PrWatch, PullRequest, PullRequestReview, Thread } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { formatAgo } from "@/components/settings/schedulesModel.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { PullChecksSection } from "./PullChecksSection.tsx";
import { PullCommentsSection } from "./PullCommentsSection.tsx";
import { PullMergeCard } from "./PullMergeCard.tsx";
import { PullRequestStateIcon } from "./PullRequestList.tsx";
import {
  PULL_REQUEST_GROUP_LABEL,
  type PullRequestEntry,
  pullRequestGroupId,
} from "./pullRequestGroups.ts";
import { repoNumberLabel } from "./pullRequestSearch.ts";
import { usePrActivity } from "./usePrActivity.ts";

const FORGE_NAME = { github: "GitHub", gitlab: "GitLab" } as const;

type Mergeable = Extract<PullRequest["status"], { kind: "known" }>["mergeable"];

const REVIEW_FACT: Record<PullRequestReview, { readonly label: string; readonly tone: string }> = {
  approved: { label: "Approved", tone: "text-success" },
  "changes-requested": { label: "Changes requested", tone: "text-danger" },
  "review-required": { label: "Review required", tone: "text-warning" },
  none: { label: "No reviews yet", tone: "text-fg-secondary" },
};

const MERGE_FACT: Record<Mergeable, { readonly label: string; readonly tone: string }> = {
  mergeable: { label: "No conflicts", tone: "text-fg" },
  conflicting: { label: "Has conflicts", tone: "text-danger" },
  unknown: { label: "Not checked yet", tone: "text-fg-secondary" },
};

function Fact({ term, children }: { readonly term: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <dt className="text-meta text-fg-muted">{term}</dt>
      <dd className="truncate text-label font-medium">{children}</dd>
    </div>
  );
}

function PullFacts({ pull }: { readonly pull: PullRequest }) {
  const status = pull.status;
  if (status.kind === "unknown") return null;

  const review = REVIEW_FACT[status.review];
  const merge = MERGE_FACT[status.mergeable];

  return (
    <dl className="grid grid-cols-1 divide-y divide-line rounded-card border border-edge bg-panel @md/pull:grid-cols-3 @md/pull:divide-x @md/pull:divide-y-0">
      <Fact term="Review">
        <span className={review.tone}>{review.label}</span>
      </Fact>
      <Fact term="Merge">
        <span className={merge.tone}>{merge.label}</span>
      </Fact>
      <Fact term="Changes">
        <span className="font-mono">
          <span className="text-success">+{status.additions.toLocaleString()}</span>{" "}
          <span className="text-danger">−{status.deletions.toLocaleString()}</span>
        </span>
        <span className="font-normal text-fg-muted">
          {" "}
          · {status.changedFiles} {status.changedFiles === 1 ? "file" : "files"}
        </span>
      </Fact>
    </dl>
  );
}

function OriginCard({
  thread,
  watch,
  watchThread,
}: {
  readonly thread: Thread | undefined;
  readonly watch: PrWatch | undefined;
  readonly watchThread: Thread | undefined;
}) {
  const linked = thread ?? watchThread;
  if (linked === undefined) return null;

  const relation = thread !== undefined ? "Opened from" : "Watched from";

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-card border border-edge bg-panel px-4 py-3">
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <p className="truncate text-body text-fg-secondary">
          {relation} <span className="font-medium text-fg">{linked.title}</span>
        </p>
        {watch !== undefined && (
          <p className="flex items-center gap-1.5 text-meta text-fg-muted">
            <span className="size-1.5 shrink-0 rounded-full bg-success" />
            Watching until {watch.until === "merged" ? "merged" : "checks finish"}
            {watch.lastCheckedAt !== undefined &&
              ` · checked ${formatAgo(watch.lastCheckedAt, Date.now())}`}
          </p>
        )}
      </div>
      <Link
        to="/threads/$threadId"
        params={{ threadId: linked.id }}
        tabIndex={0}
        className={buttonClass("outline", "md")}
      >
        Open thread
      </Link>
    </div>
  );
}

function StatePill({ entry }: { readonly entry: PullRequestEntry }) {
  const group = pullRequestGroupId(entry.pull);

  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-edge bg-panel pr-2.5 pl-2 text-meta font-medium text-fg-secondary">
      <PullRequestStateIcon entry={entry} className="size-3.5" />
      {group === "drafts" ? "Draft" : PULL_REQUEST_GROUP_LABEL[group]}
    </span>
  );
}

function BranchPill({ pull }: { readonly pull: PullRequest }) {
  return (
    <span
      title={`${pull.headBranch} → ${pull.baseBranch}`}
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-chip border border-edge bg-panel px-2 font-mono text-meta text-fg-secondary"
    >
      <Icon icon={GitBranchIcon} className="size-3.5 shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate">{pull.headBranch}</span>
      <span className="shrink-0 text-fg-muted">→</span>
      <span className="min-w-0 truncate">{pull.baseBranch}</span>
    </span>
  );
}

function PullTopBar({
  entry,
  closable,
}: {
  readonly entry: PullRequestEntry;
  readonly closable: boolean;
}) {
  return (
    <div className="flex h-8 min-w-0 items-center gap-2.5">
      <StatePill entry={entry} />
      <span className="min-w-0 truncate font-mono text-meta text-fg-muted">
        {repoNumberLabel(entry)}
      </span>
      <div className="flex-1" />
      <Button
        variant="outline"
        size="sm"
        onClick={() => openExternalUrl(entry.pull.url)}
        className="shrink-0"
      >
        Open on {FORGE_NAME[entry.forge]}
        <Icon icon={ExternalLinkIcon} className="size-3.5" />
      </Button>
      {closable && (
        <Link
          to="/pulls"
          replace
          tabIndex={0}
          aria-label="Close pull request details"
          className={buttonClass("ghost", "icon", "-mr-1.5 shrink-0 text-fg-muted")}
        >
          <Icon icon={XIcon} />
        </Link>
      )}
    </div>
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
  const byline = [
    pull.author,
    entry.projectName,
    `updated ${formatAgo(pull.updatedAt, Date.now())}`,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <article
      aria-labelledby="pull-detail-title"
      className="flex w-full max-w-4xl min-w-0 flex-col gap-8 px-6 pt-4 pb-10 @2xl/pull:px-9 @2xl/pull:pt-5"
    >
      <header className="flex flex-col">
        {showBack && (
          <Link
            to="/pulls"
            replace
            tabIndex={0}
            data-pull-back=""
            className={buttonClass("ghost", "md", "-ml-2 mb-2 self-start text-fg-secondary")}
          >
            <Icon icon={ArrowLeftIcon} />
            Pull requests
          </Link>
        )}
        <PullTopBar entry={entry} closable={!showBack} />
        <h2
          id="pull-detail-title"
          className="mt-4 text-[1.5rem] leading-8 font-semibold tracking-[-0.02em] text-pretty wrap-anywhere text-fg @2xl/pull:text-[1.75rem] @2xl/pull:leading-9"
        >
          {pull.title}
        </h2>
        <div className="mt-3.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <BranchPill pull={pull} />
          <p className="min-w-0 truncate text-meta text-fg-muted">{byline}</p>
        </div>
      </header>

      <PullFacts pull={pull} />

      {activity.state.kind !== "error" && (
        <PullMergeCard
          entry={entry}
          facts={activity.state.kind === "ready" ? activity.state.activity.merge : null}
          onMerged={activity.retry}
        />
      )}

      <OriginCard thread={thread} watch={watch} watchThread={watchThread} />

      <PullChecksSection entry={entry} state={activity.state} onRetry={activity.retry} />

      {activity.state.kind === "ready" && (
        <PullCommentsSection comments={activity.state.activity.comments} />
      )}
    </article>
  );
}
