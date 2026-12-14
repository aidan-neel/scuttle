import type { ReactNode } from "react";

interface SidebarEmptyStateProps {
  readonly mark: ReactNode;
  readonly title: string;
  readonly action: string;
  readonly onAction: () => void;
}

export function SidebarEmptyState({ mark, title, action, onAction }: SidebarEmptyStateProps) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-sidebar-empty=""
      onClick={onAction}
      className="group/empty mt-0.5 flex w-full cursor-pointer items-center gap-2.5 rounded-row border border-dashed border-line p-2 text-left outline-none transition-colors duration-100 ease-out hover:border-edge-strong hover:bg-fg/4 focus-visible:shadow-(--shadow-focus)"
    >
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-control bg-fg/5 text-fg-muted transition-colors duration-100 ease-out group-hover/empty:text-fg-secondary"
      >
        {mark}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body text-fg-secondary">{title}</span>
        <span className="truncate text-label text-fg-muted transition-colors duration-100 ease-out group-hover/empty:text-fg">
          {action}
        </span>
      </span>
    </button>
  );
}
