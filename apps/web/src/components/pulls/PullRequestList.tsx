import {
  ChevronDown as ChevronDownIcon,
  Eye as EyeIcon,
  GitDiff as GitDiffIcon,
  GitPullRequest as GitPullRequestIcon,
} from "@mynaui/icons-react";
import type { PrWatch } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { prNumberLabel } from "@/components/thread/entityLinks.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import {
  findWatch,
  type PullRequestEntry,
  type PullRequestGroup,
  type PullRequestGroupId,
  pullRequestGroupId,
} from "./pullRequestGroups.ts";

const GROUP_TONE: Record<PullRequestGroupId, string> = {
  ready: "text-success",
  running: "text-warning",
  fixes: "text-danger",
  review: "text-fg-secondary",
  unknown: "text-success",
  drafts: "text-fg-muted",
};

export function PullRequestStateIcon({
  entry,
  className,
}: {
  readonly entry: PullRequestEntry;
  readonly className?: string;
}) {
  const group = pullRequestGroupId(entry.pull);

  return (
    <Icon
      icon={group === "drafts" ? GitDiffIcon : GitPullRequestIcon}
      className={cn("size-4 shrink-0", GROUP_TONE[group], className)}
    />
  );
}

const repoName = (entry: PullRequestEntry): string =>
  entry.repo.split("/").at(-1) ?? entry.projectName;

const numberLabel = (entry: PullRequestEntry): string =>
  prNumberLabel({ forge: entry.forge, number: entry.pull.number });

export const repoNumberLabel = (entry: PullRequestEntry): string =>
  `${repoName(entry)}${numberLabel(entry)}`;

function PullRequestRow({
  entry,
  selected,
  watched,
}: {
  readonly entry: PullRequestEntry;
  readonly selected: boolean;
  readonly watched: boolean;
}) {
  const { pull } = entry;

  return (
    <li>
      <Link
        to="/pulls"
        search={{ pr: entry.key }}
        replace
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex h-9 items-center gap-2.5 rounded-row px-2.5 outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
          selected ? "bg-selected" : "hover:bg-(--wash)",
        )}
      >
        <PullRequestStateIcon entry={entry} />
        <span className="w-12 shrink-0 truncate font-mono text-meta text-fg-muted sm:w-24">
          <span className="hidden sm:inline">{repoName(entry)}</span>
          {numberLabel(entry)}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-body",
            pull.isDraft ? "text-fg-secondary" : "text-fg",
          )}
        >
          {pull.title}
        </span>
        <span className="flex w-3.5 shrink-0">
          {watched && <Icon icon={EyeIcon} label="Watched" className="size-3.5 text-fg-muted" />}
        </span>
        <span className="w-7 shrink-0 text-right text-meta text-fg-muted">
          {formatRelativeAge(pull.updatedAt)}
        </span>
      </Link>
    </li>
  );
}

export function PullRequestList({
  groups,
  selectedKey,
  watches,
}: {
  readonly groups: ReadonlyArray<PullRequestGroup>;
  readonly selectedKey: string | null;
  readonly watches: ReadonlyArray<PrWatch>;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<PullRequestGroupId>>(new Set());

  const toggle = (id: PullRequestGroupId) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-4 px-2 py-3">
      {groups.map((group) => {
        const open = !collapsed.has(group.id);
        const listId = `pull-group-${group.id}`;

        return (
          <section key={group.id} aria-label={group.label} className="flex flex-col gap-px">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => toggle(group.id)}
              className="flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2.5 text-left outline-none focus-visible:shadow-focus"
            >
              <Icon
                icon={ChevronDownIcon}
                className={cn(
                  "size-3 text-fg-muted transition-transform duration-(--dur-hover) ease-hover",
                  !open && "-rotate-90",
                )}
              />
              <span className="text-label font-medium text-fg">{group.label}</span>
              <span className="font-mono text-meta text-fg-muted">{group.entries.length}</span>
            </button>
            {open && (
              <ul id={listId} className="flex flex-col gap-px">
                {group.entries.map((entry) => (
                  <PullRequestRow
                    key={entry.key}
                    entry={entry}
                    selected={entry.key === selectedKey}
                    watched={findWatch(watches, entry) !== undefined}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
