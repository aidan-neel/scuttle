import type { DirectoryEntry } from "@scuttle/contracts";
import type { MouseEvent } from "react";
import {
  ChevronRight as ChevronRightIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { cn } from "@/lib/utils";

export const keepFocus = (event: MouseEvent) => event.preventDefault();

interface FolderRowProps {
  readonly id: string;
  readonly entry: DirectoryEntry;
  readonly active: boolean;
  readonly adding: boolean;
  readonly onSelect: () => void;
  readonly onEnter: () => void;
  readonly onAdd: () => void;
}

export function FolderRow({ id, entry, active, adding, onSelect, onEnter, onAdd }: FolderRowProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-active={active}
      onMouseDown={keepFocus}
      onClick={(event) => {
        if (entry.isGitRepo) onSelect();
        else if (event.detail <= 1) onEnter();
      }}
      onDoubleClick={() => entry.isGitRepo && onEnter()}
      className={cn(
        "group relative flex h-8 cursor-pointer items-center gap-2.5 rounded-chip px-2 transition-colors duration-(--dur-hover)",
        active ? "bg-selected" : "hover:bg-(--wash)",
      )}
    >
      {entry.isGitRepo ? (
        <Identicon name={entry.name} size="sm" />
      ) : (
        <Icon icon={FolderIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-body",
          entry.isGitRepo ? "font-medium text-fg" : "text-fg-secondary group-hover:text-fg",
        )}
      >
        {entry.name}
      </span>
      {entry.isGitRepo ? (
        <div className="relative flex h-6 w-12 shrink-0 items-center justify-end">
          <span className="flex items-center gap-1 rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted transition-opacity duration-100 group-hover:opacity-0 group-data-[active=true]:opacity-0">
            <Icon icon={GitBranchIcon} className="size-[0.8125rem]" />
            Git
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            tabIndex={-1}
            disabled={adding}
            onClick={(event) => {
              event.stopPropagation();
              onAdd();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="absolute right-0 opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-data-[active=true]:opacity-100"
          >
            Add
          </Button>
        </div>
      ) : (
        <Icon
          icon={ChevronRightIcon}
          className="size-[0.9375rem] shrink-0 text-fg-faint opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-data-[active=true]:opacity-100"
        />
      )}
    </div>
  );
}
