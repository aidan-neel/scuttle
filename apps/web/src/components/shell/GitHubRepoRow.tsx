import { Book as BookIcon, Lock as LockIcon } from "@mynaui/icons-react";
import type { GithubRepo } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { keepFocus } from "./FolderRow.tsx";

interface GitHubRepoRowProps {
  readonly id: string;
  readonly repo: GithubRepo;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly onClone: () => void;
}

export function GitHubRepoRow({ id, repo, active, onSelect, onClone }: GitHubRepoRowProps) {
  const pushed = repo.pushedAt ?? repo.updatedAt;

  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-active={active}
      onMouseDown={keepFocus}
      onClick={onSelect}
      onDoubleClick={onClone}
      className={cn(
        "group flex min-h-8 cursor-pointer items-center gap-2.5 rounded-chip px-2 py-1.5 transition-colors duration-(--dur-hover)",
        active ? "bg-selected" : "hover:bg-(--wash)",
      )}
    >
      <Icon icon={BookIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-body">
            <span className="text-fg-muted">{repo.owner}/</span>
            <span className="font-medium text-fg">{repo.name}</span>
          </span>
          {repo.isPrivate && (
            <Icon
              icon={LockIcon}
              label="Private"
              className="size-[0.8125rem] shrink-0 text-fg-muted"
            />
          )}
        </div>
        {repo.description !== null && repo.description.length > 0 && (
          <div className="truncate text-meta text-fg-muted">{repo.description}</div>
        )}
      </div>
      {pushed !== null && (
        <time dateTime={pushed} className="shrink-0 text-meta text-fg-faint tabular-nums">
          {formatRelativeAge(pushed)}
        </time>
      )}
    </div>
  );
}
