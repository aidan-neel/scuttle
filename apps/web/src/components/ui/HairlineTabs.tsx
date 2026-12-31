import { motion, useReducedMotion } from "motion/react";
import { type KeyboardEvent, useId } from "react";
import { spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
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

/** Text tabs whose first label starts on the column's own left edge, marked by a thin underline. */
export function HairlineTabs<Id extends string>({
  label,
  tabs,
  value,
  onChange,
  panelId,
  className,
}: {
  readonly label: string;
  readonly tabs: ReadonlyArray<TabOption<Id>>;
  readonly value: Id;
  readonly onChange: (id: Id) => void;
  readonly panelId?: string;
  readonly className?: string;
}) {
  const underlineId = useId();
  const still = useReducedMotion() === true || isSoftwareRenderer();

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = tabs[TAB_STEPS[event.key]?.(index, tabs.length) ?? -1];
    if (next === undefined) return;

    event.preventDefault();
    onChange(next.id);
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)
      ?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("flex shrink-0 items-center gap-5", className)}
    >
      {tabs.map((tab, index) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-tab={tab.id}
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative flex h-9 cursor-pointer items-center rounded-[0.25rem] text-label font-medium whitespace-nowrap outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
            )}
          >
            {tab.label}
            {active && (
              <motion.span
                aria-hidden
                {...(still ? {} : { layoutId: underlineId, layoutDependency: value })}
                transition={spring.snappy}
                className="absolute inset-x-0 bottom-0 h-[1.5px] bg-fg"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
