import {
  ChevronDown as ChevronDownIcon,
  Eye as EyeIcon,
  GitDiff as GitDiffIcon,
  GitPullRequest as GitPullRequestIcon,
} from "@mynaui/icons-react";
import type { PrWatch } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { type KeyboardEvent, useState } from "react";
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
import { numberLabel, repoName } from "./pullRequestSearch.ts";
import { warmPrActivity } from "./usePrActivity.ts";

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
  const next = rows[step(rows.indexOf(target), rows.length - 1)];
  event.preventDefault();
  next?.focus();
};

function PullRequestRow({
  entry,
  selected,
  watched,
  tabStop,
  onFocus,
}: {
  readonly entry: PullRequestEntry;
  readonly selected: boolean;
  readonly watched: boolean;
  readonly tabStop: boolean;
  readonly onFocus: () => void;
}) {
  const { pull } = entry;

  return (
    <li>
      <Link
        to="/pulls"
        search={{ pr: entry.key }}
        replace
        data-pull-row=""
        data-pull-key={entry.key}
        tabIndex={tabStop ? 0 : -1}
        onFocus={() => {
          warmPrActivity(entry);
          onFocus();
        }}
        onPointerEnter={() => warmPrActivity(entry)}
        onClick={(event) => event.currentTarget.focus()}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex h-9 items-center gap-2.5 rounded-row px-2.5 outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
          selected ? "bg-selected" : "hover:bg-(--wash)",
        )}
      >
        <PullRequestStateIcon entry={entry} />
        <span className="flex w-12 shrink-0 font-mono text-meta text-fg-muted sm:w-28">
          <span className="hidden min-w-0 truncate sm:inline">{repoName(entry)}</span>
          <span data-pull-number="" className="shrink-0">
            {numberLabel(entry)}
          </span>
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
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const rowKeys = groups.flatMap((group) =>
    collapsed.has(group.id) ? [] : group.entries.map((entry) => entry.key),
  );
  const tabStopKey =
    [focusedKey, selectedKey].find((key) => key !== null && rowKeys.includes(key)) ??
    rowKeys[0] ??
    null;

  const toggle = (id: PullRequestGroupId) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-4 px-2 py-3" onKeyDown={moveRowFocus}>
      {groups.map((group) => {
        const open = !collapsed.has(group.id);
        const listId = `pull-group-${group.id}`;

        return (
          <section key={group.id} aria-label={group.label} className="flex flex-col gap-px">
            <button
              type="button"
              tabIndex={0}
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
              <span className="text-label font-medium text-fg-secondary">{group.label}</span>
              <span className="text-meta text-fg-muted tabular-nums">{group.entries.length}</span>
            </button>
            {open && (
              <ul id={listId} className="flex flex-col gap-px">
                {group.entries.map((entry) => (
                  <PullRequestRow
                    key={entry.key}
                    entry={entry}
                    selected={entry.key === selectedKey}
                    watched={findWatch(watches, entry) !== undefined}
                    tabStop={entry.key === tabStopKey}
                    onFocus={() => setFocusedKey(entry.key)}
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
