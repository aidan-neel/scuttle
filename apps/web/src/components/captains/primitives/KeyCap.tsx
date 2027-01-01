import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function KeyCap({
  selected = false,
  className,
  children,
}: {
  readonly selected?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[1.125rem] min-w-[1.125rem] shrink-0 items-center justify-center rounded-key bg-(--wash-strong) px-1 font-sans text-micro font-semibold tabular-nums select-none",
        selected ? "text-fg" : "text-fg-secondary",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
