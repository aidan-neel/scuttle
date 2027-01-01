import { useLiveNow } from "@/lib/liveClock.ts";
import { cn } from "@/lib/utils";
import { WorkingDots } from "../primitives/index.ts";

const SECOND_MS = 1_000;

export const formatWorkingTime = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / SECOND_MS));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${rest}m`;
};

export function LiveStatusTail({
  step,
  startedAt,
  className,
}: {
  readonly step: string;
  readonly startedAt: string;
  readonly className?: string;
}) {
  const now = useLiveNow(true);
  const startedMs = Date.parse(startedAt);

  return (
    <div className={cn("flex h-[1.375rem] min-w-0 items-center gap-[0.5625rem] pl-0.5", className)}>
      <WorkingDots />
      <span role="status" className="min-w-0 truncate text-label text-fg-muted">
        {step}
      </span>
      {Number.isFinite(startedMs) && (
        <span className="shrink-0 text-meta text-fg-faint tabular-nums">
          {formatWorkingTime(now - startedMs)}
        </span>
      )}
    </div>
  );
}
