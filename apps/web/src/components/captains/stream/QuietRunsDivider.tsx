import type { CaptainQuietRun } from "@scuttle/contracts";
import { ChevronRight, ClockCircle } from "@mynaui/icons-react";
import { useId, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { cn } from "@/lib/utils";

const sharedSource = (runs: ReadonlyArray<CaptainQuietRun>): string | null => {
  const source = runs[0]?.source ?? "";
  return source !== "" && runs.every((run) => run.source === source) ? source : null;
};

export function QuietRunsDivider({
  runs,
  className,
}: {
  readonly runs: ReadonlyArray<CaptainQuietRun>;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (runs.length === 0) return null;

  const source = sharedSource(runs);

  return (
    <div className={className}>
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)}
        className="group flex h-5 w-full cursor-pointer items-center gap-2.5 rounded-chip text-meta outline-none focus-visible:shadow-focus"
      >
        <span aria-hidden className="h-px min-w-4 flex-1 bg-line" />
        <Icon icon={ClockCircle} className="size-3.5 shrink-0 text-fg-faint" />
        <span className="shrink-0 text-fg-muted transition-colors duration-(--dur-hover) ease-hover group-hover:text-fg-secondary">
          {runs.length} quiet {runs.length === 1 ? "run" : "runs"}
        </span>
        {source !== null && <span className="min-w-0 truncate text-fg-faint">{source}</span>}
        <Icon
          icon={ChevronRight}
          className={cn(
            "size-[0.8125rem] shrink-0 text-fg-faint transition-transform duration-(--dur-hover) ease-hover motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        <span aria-hidden className="h-px min-w-4 flex-1 bg-line" />
      </button>
      {open && (
        <ul id={listId} className="mx-auto flex max-w-[30rem] flex-col gap-1.5 pt-2.5">
          {runs.map((run) => (
            <li key={run.id} className="flex items-baseline gap-3 text-label">
              <span className="min-w-0 flex-1 text-fg-secondary">
                {source === null && run.source !== "" && (
                  <span className="mr-2 text-fg-faint">{run.source}</span>
                )}
                {run.summary}
              </span>
              <time
                dateTime={run.createdAt}
                className="shrink-0 text-meta text-fg-faint tabular-nums"
              >
                {formatClockTime(run.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
