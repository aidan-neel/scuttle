import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const ROW_COUNT = 2;

/** Two rows at rest. A search shows everything it found. */
export const shownRows = <Item,>(
  items: ReadonlyArray<Item>,
  searching: boolean,
  atRest = ROW_COUNT,
): ReadonlyArray<Item> => (searching ? items : items.slice(0, atRest));

const HEADER_BUTTON =
  "cursor-pointer rounded-chip text-button font-medium text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg focus-visible:shadow-focus";

export function HubSection({
  title,
  trailing,
  onOpen,
  children,
}: {
  readonly title: string;
  readonly trailing?: ReactNode;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1">
      <div className="flex h-[1.375rem] items-center justify-between gap-2 px-2">
        <h3 className="flex min-w-0">
          <button
            type="button"
            tabIndex={0}
            data-roving-item
            onClick={onOpen}
            className={HEADER_BUTTON}
          >
            {title}
          </button>
        </h3>
        {trailing}
      </div>
      {children}
    </section>
  );
}

export function HubRow({
  glyph,
  name,
  detail,
  trailing,
  onOpen,
}: {
  readonly glyph: ReactNode;
  readonly name: string;
  readonly detail?: string;
  readonly trailing?: ReactNode;
  readonly onOpen: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-roving-item
      data-hub-hit
      title={name}
      onClick={onOpen}
      className="flex h-[1.875rem] w-full min-w-0 cursor-pointer items-center gap-[0.5625rem] rounded-row px-2 text-left text-button text-fg outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus active:bg-(--wash-strong)"
    >
      <span className="grid w-[1.125rem] shrink-0 place-items-center">{glyph}</span>
      <span className="flex min-w-0 flex-1 items-center gap-[0.5625rem]">
        <span className="truncate">{name}</span>
        {detail !== undefined && <span className="shrink-0 text-fg-faint">{detail}</span>}
      </span>
      {trailing}
    </button>
  );
}

export function RowMeta({ children }: { readonly children: ReactNode }) {
  return <span className="shrink-0 text-meta text-fg-faint tabular-nums">{children}</span>;
}

/** The whole card opens the tab, while its header stays the one thing to focus and name. */
export function HubCard({
  title,
  meta,
  onOpen,
  className,
  children,
}: {
  readonly title: string;
  readonly meta: ReactNode;
  readonly onOpen: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "relative flex min-w-0 flex-col rounded-card bg-panel shadow-raised px-3 pt-2.5",
        className,
      )}
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 className="flex shrink-0">
          <button
            type="button"
            tabIndex={0}
            data-roving-item
            onClick={onOpen}
            className={cn(
              HEADER_BUTTON,
              "focus-visible:shadow-none after:absolute after:inset-0 after:rounded-card after:transition-colors after:duration-(--dur-hover) after:ease-hover hover:text-fg-muted hover:after:bg-(--wash) focus-visible:after:shadow-focus",
            )}
          >
            {title}
          </button>
        </h3>
        {meta}
      </div>
      {children}
    </section>
  );
}
