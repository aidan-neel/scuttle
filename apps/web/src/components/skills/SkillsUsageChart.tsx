import { ArrowUp as ArrowUpIcon, EditOne as EditOneIcon } from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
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

export function AskSkillLeadFooter({
  leadAgent,
  disabled,
  onEdit,
  onAsk,
}: {
  readonly leadAgent: Agent | null;
  readonly disabled: boolean;
  readonly onEdit: () => void;
  readonly onAsk: (instruction: string) => void;
}) {
  const [change, setChange] = useState<string | null>(null);
  const leadName = leadAgent?.name ?? "agent";

  if (change === null) {
    return (
      <footer className="mt-4 grid shrink-0 grid-cols-2 gap-2 pt-1">
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={disabled}
          className="bg-raised hover:bg-hover"
          onClick={onEdit}
        >
          <Icon icon={EditOneIcon} />
          Edit
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={disabled}
          className="bg-raised hover:bg-hover"
          onClick={() => setChange("")}
        >
          {leadAgent !== null && (
            <BotIdenticon avatar={botAvatarFor(leadAgent)} size="sm" className="size-4" />
          )}
          {leadAgent !== null ? `Ask ${leadAgent.name} to edit` : "Ask agent to edit"}
        </Button>
      </footer>
    );
  }

  const trimmed = change.trim();

  return (
    <form
      className="mt-4 flex h-10 shrink-0 items-center gap-2.5 rounded-[0.75rem] bg-composer pr-1.5 pl-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed.length === 0) return;
        onAsk(trimmed);
        setChange(null);
      }}
    >
      {leadAgent !== null && (
        <BotIdenticon avatar={botAvatarFor(leadAgent)} size="sm" className="size-4 shrink-0" />
      )}
      <input
        type="text"
        aria-label={`Ask ${leadName} to edit`}
        autoFocus
        className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
        onBlur={() => {
          if (change === "") setChange(null);
        }}
        onChange={(event) => setChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setChange(null);
        }}
        placeholder="What should change?"
        value={change}
      />
      <button
        type="submit"
        tabIndex={0}
        aria-label="Send"
        disabled={trimmed.length === 0}
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full outline-none transition-colors focus-visible:shadow-focus",
          trimmed.length > 0
            ? "cursor-pointer bg-primary text-on-primary hover:opacity-90"
            : "cursor-default bg-fg/8 text-fg-faint",
        )}
      >
        <Icon icon={ArrowUpIcon} className="size-4" />
      </button>
    </form>
  );
}
