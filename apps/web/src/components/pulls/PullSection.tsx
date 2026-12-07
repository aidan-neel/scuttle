import type { ReactNode } from "react";

export function PullSection({
  id,
  title,
  summary,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h3 id={id} className="text-label font-semibold text-fg">
          {title}
        </h3>
        <span className="min-w-0 truncate text-meta text-fg-muted">{summary}</span>
      </div>
      {children}
    </section>
  );
}
