import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils.ts";

export interface TabOption<Id extends string> {
  readonly id: Id;
  readonly label: string;
}

const TAB_STEPS: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
};

export function ReviewTabStrip<Id extends string>({
  label,
  tabs,
  value,
  onChange,
  panelId,
}: {
  readonly label: string;
  readonly tabs: ReadonlyArray<TabOption<Id>>;
  readonly value: Id;
  readonly onChange: (id: Id) => void;
  readonly panelId?: string;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = tabs[TAB_STEPS[event.key]?.(index, tabs.length) ?? -1];
    if (next === undefined) return;

    event.preventDefault();
    onChange(next.id);
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-review-tab="${next.id}"]`)
      ?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className="flex shrink-0 items-center gap-1">
      {tabs.map((tab, index) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-review-tab={tab.id}
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "flex h-7 cursor-pointer items-center rounded-control px-2.5 text-label font-medium whitespace-nowrap outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "bg-fg/6 text-fg" : "text-fg-muted hover:bg-fg/4 hover:text-fg-secondary",
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
