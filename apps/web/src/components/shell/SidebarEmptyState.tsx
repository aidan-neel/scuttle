import type { ReactNode } from "react";

interface SidebarEmptyStateProps {
  readonly mark: ReactNode;
  readonly action: string;
  readonly onAction: () => void;
}

export function SidebarEmptyState({ mark, action, onAction }: SidebarEmptyStateProps) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-sidebar-empty=""
      onClick={onAction}
      className="flex h-[1.875rem] w-full cursor-pointer items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
    >
      <span aria-hidden className="grid shrink-0 place-items-center">
        {mark}
      </span>
      <span className="min-w-0 flex-1 truncate">{action}</span>
    </button>
  );
}
