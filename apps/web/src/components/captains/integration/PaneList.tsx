import { ChevronLeft as BackIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";

/** The bar over an open file, with the way back to the list it came from. */
export function PaneBack({
  label,
  title,
  onBack,
}: {
  readonly label: string;
  readonly title: string;
  readonly onBack: () => void;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 px-2.5">
      <Button variant="ghost" size="icon" aria-label={label} onClick={onBack}>
        <Icon icon={BackIcon} />
      </Button>
      <span title={title} className="min-w-0 truncate text-button font-medium text-fg">
        {title}
      </span>
    </div>
  );
}

export function PaneList({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      onKeyDown={moveRovingFocus}
      className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pt-1 pb-4"
    >
      {children}
    </ul>
  );
}

export function PaneListRow({
  name,
  glyph,
  trailing,
  onOpen,
}: {
  readonly name: string;
  readonly glyph: ReactNode;
  readonly trailing?: ReactNode;
  readonly onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        data-roving-item
        onClick={onOpen}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-control px-2 text-left text-button text-fg outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus"
      >
        <span className="flex size-4 shrink-0 items-center justify-center text-fg-muted">
          {glyph}
        </span>
        <span title={name} className="min-w-0 flex-1 truncate">
          {name}
        </span>
        {trailing}
      </button>
    </li>
  );
}
