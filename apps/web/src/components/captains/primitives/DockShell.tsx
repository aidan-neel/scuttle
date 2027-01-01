import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function DockShell({
  label,
  composer,
  className,
  children,
}: {
  readonly label: string;
  readonly composer?: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn("flex flex-col rounded-dock border border-edge bg-panel p-1.5", className)}
    >
      {children}
      {composer !== undefined && <div className="rounded-composer bg-composer">{composer}</div>}
    </section>
  );
}
