import type { KeyboardEvent } from "react";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { cn } from "@/lib/utils.ts";

export type PullTab = "open" | "watching";

interface TabCount {
  readonly shown: number;
  readonly total: number;
}

const TABS: ReadonlyArray<{ readonly id: PullTab; readonly label: string }> = [
  { id: "open", label: "Open" },
  { id: "watching", label: "Watching" },
];

const TAB_STEPS: Record<string, (index: number) => number> = {
  ArrowRight: (index) => (index + 1) % TABS.length,
  ArrowLeft: (index) => (index - 1 + TABS.length) % TABS.length,
  Home: () => 0,
  End: () => TABS.length - 1,
};

export function PullTabs({
  tab,
  onTabChange,
  counts,
  filtered,
}: {
  readonly tab: PullTab;
  readonly onTabChange: (tab: PullTab) => void;
  readonly counts: Record<PullTab, TabCount>;
  readonly filtered: boolean;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = TAB_STEPS[event.key];
    const next = step === undefined ? undefined : TABS[step(index)];
    if (next === undefined) return;

    event.preventDefault();
    onTabChange(next.id);
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-pull-tab="${next.id}"]`)
      ?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Pull request filters"
      className="relative flex items-center gap-5 self-stretch"
    >
      <HorizontalSlidingIndicator
        activeKey={tab}
        matchCross={false}
        className="bottom-[-1px] h-0.5 rounded-full bg-fg"
      />
      {TABS.map((item, index) => {
        const active = item.id === tab;
        const count = counts[item.id];

        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            data-pull-tab={item.id}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onTabChange(item.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative flex h-full cursor-pointer items-center gap-1.5 text-body outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
            )}
          >
            {item.label}{" "}
            <span className="font-mono text-meta text-fg-muted">
              {filtered ? `${count.shown} of ${count.total}` : count.total}
            </span>
          </button>
        );
      })}
    </div>
  );
}
