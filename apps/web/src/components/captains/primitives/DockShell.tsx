import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function DockShell({
  label,
  composer,
  bareComposer = false,
  className,
  children,
}: {
  readonly label: string;
  readonly composer?: ReactNode;
  /** For a composer that draws its own surface. */
  readonly bareComposer?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      data-dock-frame=""
      className={cn("flex flex-col rounded-dock border border-edge bg-panel p-1.5", className)}
    >
      {children}
      {composer !== undefined && (
        <div data-dock-frame="" className={bareComposer ? "" : "rounded-composer bg-composer"}>
          {composer}
        </div>
      )}
    </section>
  );
}
