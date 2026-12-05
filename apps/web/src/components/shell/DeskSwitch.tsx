import type { KeyboardEvent } from "react";
import { HORIZON_ACCENT } from "@/components/backdrop/accents.ts";
import { DitherAccent } from "@/components/backdrop/DitherAccent.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { cn } from "@/lib/utils.ts";

export type Desk = "build" | "review";

interface DeskOption {
  readonly id: Desk;
  readonly label: string;
}

export const DESKS: readonly DeskOption[] = [
  { id: "build", label: "Build" },
  { id: "review", label: "Review" },
];

export const deskTabId = (desk: Desk) => `sidebar-desk-tab-${desk}`;
export const deskPanelId = (desk: Desk) => `sidebar-desk-panel-${desk}`;

export function deskAfterKey(current: Desk, key: string): Desk | null {
  const index = DESKS.findIndex((desk) => desk.id === current);
  const last = DESKS.length - 1;
  switch (key) {
    case "ArrowRight":
      return DESKS[index === last ? 0 : index + 1]?.id ?? null;
    case "ArrowLeft":
      return DESKS[index <= 0 ? last : index - 1]?.id ?? null;
    case "Home":
      return DESKS[0]?.id ?? null;
    case "End":
      return DESKS[last]?.id ?? null;
    default:
      return null;
  }
}

interface DeskSwitchProps {
  readonly value: Desk;
  readonly onChange: (next: Desk) => void;
  readonly className?: string;
}

export function DeskSwitch({ value, onChange, className }: DeskSwitchProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = deskAfterKey(value, event.key);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-desk="${next}"]`)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Desk"
      onKeyDown={onKeyDown}
      className={cn(
        "relative flex h-8 items-center gap-0.5 rounded-row bg-(--wash) p-0.5",
        className,
      )}
    >
      <HorizontalSlidingIndicator
        activeKey={value}
        className="rounded-control [background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))] shadow-(--shadow-raised)"
      />
      {DESKS.map((desk) => {
        const selected = desk.id === value;
        return (
          <button
            key={desk.id}
            type="button"
            role="tab"
            id={deskTabId(desk.id)}
            aria-selected={selected}
            aria-controls={deskPanelId(desk.id)}
            tabIndex={selected ? 0 : -1}
            data-desk={desk.id}
            onClick={() => onChange(desk.id)}
            className={cn(
              "relative h-7 min-w-0 flex-1 cursor-pointer rounded-control text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              selected ? "font-semibold text-fg" : "font-medium text-fg-secondary hover:text-fg",
            )}
          >
            <span className="relative z-10">{desk.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ReviewDeskPanel() {
  return (
    <div className="mt-1 min-h-0 flex-1 pt-0.5">
      <div
        role="tabpanel"
        id={deskPanelId("review")}
        aria-labelledby={deskTabId("review")}
        tabIndex={0}
        className="rounded-row outline-none focus-visible:shadow-focus"
      >
        <div className="relative mx-2 mt-1 mb-2 h-24 overflow-hidden rounded-card bg-fg/4">
          <DitherAccent accent={HORIZON_ACCENT} animate={false} className="absolute inset-0" />
        </div>
        <h2 className="flex h-8 items-center px-2 text-button font-medium text-fg">Coming soon</h2>
        <p className="px-2 py-2 text-label text-pretty text-fg-muted">
          Pull requests, reviews, and guidelines will live here.
        </p>
      </div>
    </div>
  );
}
