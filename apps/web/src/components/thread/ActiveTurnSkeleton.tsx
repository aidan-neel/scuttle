import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";

/** Marks the end of a turn the model is still working on, quiet enough to read past. */
export function ActiveTurnSkeleton() {
  return (
    <div
      aria-hidden="true"
      data-active-skeleton=""
      className={cn(
        "pointer-events-none flex flex-col gap-2 pt-3 pb-0.5 opacity-60",
        !isSoftwareRenderer() && "animate-breathe motion-reduce:animate-none",
      )}
    >
      <span className="h-2.5 w-44 rounded-full bg-fg/[0.04]" />
      <span className="h-2.5 w-28 rounded-full bg-fg/[0.04]" />
    </div>
  );
}
