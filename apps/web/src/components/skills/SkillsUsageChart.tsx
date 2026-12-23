import { useState } from "react";
import { cn } from "@/lib/utils.ts";

const formatDayAgo = (daysAgo: number): string => {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
};

export function SkillSparkline({
  uses,
  className,
}: {
  readonly uses: ReadonlyArray<number>;
  readonly className?: string;
}) {
  const normalized = uses.length > 0 ? uses : Array.from({ length: 30 }, () => 0);
  const peak = Math.max(1, ...normalized);

  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex h-5 w-[118px] items-end gap-px", className)}
    >
      {normalized.map((count, day) => (
        <span
          key={day}
          className={cn("min-h-px flex-1 rounded-t-[1px]", count > 0 ? "bg-fg-muted" : "bg-fg/12")}
          style={{ height: `${count > 0 ? Math.max(12, (count / peak) * 100) : 6}%` }}
        />
      ))}
    </span>
  );
}

export function SkillUsageChart({
  uses,
  windowDays,
}: {
  readonly uses: ReadonlyArray<number>;
  readonly windowDays: number;
}) {
  const normalized = uses.length > 0 ? uses : Array.from({ length: windowDays }, () => 0);
  const [active, setActive] = useState<number | null>(null);
  const peak = Math.max(1, ...normalized);
  const total = normalized.reduce((sum, count) => sum + count, 0);

  const moveBy = (step: number) =>
    setActive((day) =>
      Math.min(normalized.length - 1, Math.max(0, (day ?? normalized.length - 1) + step)),
    );

  return (
    <section aria-label={`Uses in the last ${windowDays} days`}>
      <p className="flex items-baseline gap-2.5" role="status">
        <span className="text-[1.75rem] leading-9 font-medium tracking-[-0.02em] text-fg tabular-nums">
          {active === null ? total.toLocaleString("en-GB") : (normalized[active] ?? 0)}
        </span>
        <span className="text-label text-fg-secondary">
          {active === null
            ? `uses in the last ${windowDays} days`
            : `on ${formatDayAgo(normalized.length - 1 - active)}`}
        </span>
      </p>
      <div
        aria-label="Uses per day"
        className="mt-5 flex h-24 gap-2 rounded-sm outline-none focus-visible:shadow-focus"
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            moveBy(-1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            moveBy(1);
          }
        }}
        onPointerLeave={() => setActive(null)}
        role="group"
        tabIndex={0}
      >
        {normalized.map((count, day) => (
          <span key={day} className="flex flex-1 items-end" onPointerEnter={() => setActive(day)}>
            <span
              className={cn(
                "w-full rounded-t-[4px] transition-opacity duration-100",
                count > 0 ? "bg-primary" : "bg-fg/8",
                active !== null && active !== day && "opacity-40",
              )}
              style={{ height: `${count > 0 ? Math.max(8, (count / peak) * 100) : 4}%` }}
            />
          </span>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-meta text-fg-muted">
        <span>{formatDayAgo(normalized.length - 1)}</span>
        <span>{formatDayAgo(0)}</span>
      </div>
    </section>
  );
}
