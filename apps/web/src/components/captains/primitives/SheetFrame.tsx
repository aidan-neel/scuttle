import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function SheetFrame({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-canvas border border-line bg-canvas",
        className,
      )}
      {...props}
    />
  );
}
