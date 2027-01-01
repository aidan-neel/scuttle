import { Children, type ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

/** Short facts on one line, apart by quiet middots. Each dot trails its fact, so a wrapped line starts flush. */
export function MetaLine({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const facts = Children.toArray(children);
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center", className)}>
      {facts.map((fact, index) => (
        <span key={index} className="flex max-w-full min-w-0 items-center">
          {fact}
          {index < facts.length - 1 && (
            <span aria-hidden className="px-1.5 text-fg-faint">
              ·
            </span>
          )}
        </span>
      ))}
    </div>
  );
}
