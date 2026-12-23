import type { ReactNode, Ref } from "react";

interface SidebarEmptyStateProps {
  readonly mark: ReactNode;
  readonly title: string;
  readonly action: string;
  readonly onAction: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly ariaLabel?: string;
}

export function SidebarEmptyState({
  mark,
  title,
  action,
  onAction,
  buttonRef,
  ariaLabel,
}: SidebarEmptyStateProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      tabIndex={0}
      aria-label={ariaLabel}
      data-sidebar-empty=""
      onClick={onAction}
      className="group/empty mt-0.5 flex w-full cursor-pointer items-center gap-2.5 rounded-card bg-fg/3 p-2 text-left outline-none transition-colors duration-100 ease-out hover:bg-fg/5 focus-visible:shadow-(--shadow-focus)"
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
