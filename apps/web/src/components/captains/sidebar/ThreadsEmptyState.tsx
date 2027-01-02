import { EditOne, Filter } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";

export function ThreadsEmptyState({
  filtered,
  onNewThread,
  onClearFilters,
}: {
  readonly filtered: boolean;
  readonly onNewThread: () => void;
  readonly onClearFilters: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-threads-empty=""
      onClick={filtered ? onClearFilters : onNewThread}
      className="group/empty mt-0.5 flex h-[3.25rem] w-full cursor-pointer items-center gap-3 rounded-card px-2 ring-1 ring-edge ring-inset text-left outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus active:bg-(--wash-strong)"
    >
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-row bg-(--wash-strong) text-fg-muted transition-[color] duration-(--dur-hover) ease-hover group-hover/empty:text-fg"
      >
        <Icon icon={filtered ? Filter : EditOne} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-label font-medium text-fg">
          {filtered ? "No matches" : "No threads"}
        </span>
        <span className="block truncate text-meta text-fg-muted">
          {filtered ? "Clear filters" : "New thread"}
        </span>
      </span>
    </button>
  );
}
