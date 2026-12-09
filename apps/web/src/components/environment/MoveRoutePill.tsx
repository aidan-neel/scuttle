import { ArrowRight as ArrowRightIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export type RouteEnd = { readonly name: string; readonly marker: ReactNode };

function End({ end, className }: { readonly end: RouteEnd; readonly className: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span aria-hidden className="grid size-4 shrink-0 place-items-center text-fg-muted">
        {end.marker}
      </span>
      <span className="truncate" title={end.name}>
        {end.name}
      </span>
    </span>
  );
}

export function MoveRoutePill({
  from,
  to,
}: {
  readonly from: RouteEnd;
  readonly to: RouteEnd | null;
}) {
  return (
    <p
      aria-live="polite"
      className="flex h-7 max-w-full items-center gap-2 self-start rounded-control bg-fg/[0.035] px-2.5 text-label shadow-[inset_0_0_0_1px_var(--color-dialog-line)]"
    >
      <span className="sr-only">From </span>
      <End end={from} className="text-fg-muted" />
      <Icon icon={ArrowRightIcon} className="size-3.5 shrink-0 text-fg-faint" />
      <span className="sr-only"> to </span>
      {to === null ? (
        <span className="truncate text-fg-faint">Choose a destination</span>
      ) : (
        <End end={to} className="font-medium text-fg" />
      )}
    </p>
  );
}
