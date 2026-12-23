import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { EffortLevel } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode, WheelEvent } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { ChipItem, UpstreamGroup } from "@/lib/modelGrouping.ts";
import { useHeightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { ReasoningSlider } from "./ReasoningSlider.tsx";

const SHORT_EFFORT_LABELS: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

const scrollSideways = (event: WheelEvent<HTMLDivElement>) => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.currentTarget.scrollLeft += event.deltaY;
  }
};

interface FilterProps {
  readonly items: ReadonlyArray<ChipItem>;
  readonly active: string;
  readonly onSelect: (key: string) => void;
}

/** One logo per provider; the selected tab opens up to its name, which tells two accounts apart. */
export function ProviderTabs({ items, active, onSelect }: FilterProps) {
  return (
    <div
      onWheel={scrollSideways}
      className="scrollbar-none flex items-center gap-0.5 overflow-x-auto px-1.5 pb-1.5"
    >
      {items.map((item) => {
        const selected = item.key === active;
        return (
          <button
            key={item.key}
            type="button"
            tabIndex={0}
            aria-pressed={selected}
            aria-label={item.label}
            title={item.label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(item.key)}
            onTransitionEnd={(event) => {
              if (selected) {
                event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              }
            }}
            className={cn(
              "flex h-7 shrink-0 cursor-pointer items-center rounded-chip px-2 text-label whitespace-nowrap outline-none transition-colors duration-100 focus-visible:shadow-focus",
              selected ? "bg-(--wash-strong) text-fg" : "text-fg-muted hover:text-fg",
            )}
          >
            {item.brand === undefined ? (
              item.label
            ) : (
              <>
                <BrandLogo brand={item.brand} className="size-[0.9375rem] shrink-0" />
                <span
                  className={cn(
                    "grid transition-[grid-template-columns] duration-200 ease-out-quint",
                    selected ? "grid-cols-[1fr]" : "grid-cols-[0fr]",
                  )}
                >
                  <span className="overflow-hidden">
                    <span className="pl-[0.4375rem]">{item.label}</span>
                  </span>
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function UpstreamChips({ items, active, onSelect }: FilterProps) {
  return (
    <div
      onWheel={scrollSideways}
      className="scrollbar-none flex items-center gap-0.5 overflow-x-auto px-1.5 pb-1.5"
    >
      {items.map((item) => {
        const selected = item.key === active;
        return (
          <button
            key={item.key}
            type="button"
            tabIndex={0}
            aria-pressed={selected}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(item.key)}
            className={cn(
              "flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-chip px-2 text-meta whitespace-nowrap outline-none transition-colors duration-100 focus-visible:shadow-focus",
              selected ? "bg-(--wash-strong) text-fg" : "text-fg-muted hover:text-fg",
            )}
          >
            {item.label}
            {item.count !== undefined && (
              <span className="text-fg-faint tabular-nums">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ModelGroupLabel({ children }: { readonly children: ReactNode }) {
  return <div className="truncate px-2 pt-1.5 pb-1 text-meta text-fg-faint">{children}</div>;
}

export function CollapsibleUpstream({
  group,
  open,
  onToggle,
  children,
}: {
  readonly group: UpstreamGroup;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  const reveal = useHeightReveal();

  return (
    <div role="group" aria-label={group.upstream.label}>
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        className="flex h-8 w-full cursor-pointer items-center gap-1 rounded-chip px-2 text-left text-meta text-fg-muted outline-none transition-colors duration-100 hover:text-fg focus-visible:shadow-focus"
      >
        <span className="min-w-0 truncate">{group.upstream.label}</span>
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-3 shrink-0 transition-transform duration-150 ease-out",
            open && "rotate-90",
          )}
        />
        <span className="ml-auto shrink-0 text-fg-faint tabular-nums">{group.entries.length}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div {...reveal} className="overflow-hidden">
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function EffortBar({
  efforts,
  value,
  onChange,
}: {
  readonly efforts: ReadonlyArray<EffortLevel>;
  readonly value: EffortLevel;
  readonly onChange: (effort: EffortLevel) => void;
}) {
  return (
    <div className="flex h-[2.8125rem] items-center gap-3.5 border-t border-edge px-3.5 text-label">
      <span className="text-fg-muted">Effort</span>
      <ReasoningSlider efforts={efforts} value={value} onChange={onChange} />
      <span className="w-[2.375rem] shrink-0 text-right font-medium text-fg">
        {SHORT_EFFORT_LABELS[value]}
      </span>
    </div>
  );
}
