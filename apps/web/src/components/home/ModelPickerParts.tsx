import { motion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import type { ChipItem } from "@/lib/modelGrouping.ts";
import { spring } from "@/lib/motion.ts";
import { remToPx } from "@/lib/uiScale.ts";

const MAX_LIST_HEIGHT_REM = 20;

export function MorphingModelList({ children }: { readonly children: ReactNode }) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<{ readonly height: number; readonly animate: boolean } | null>(
    null,
  );

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const cap = Math.round(remToPx(MAX_LIST_HEIGHT_REM));
    const apply = (height: number) => {
      const next = Math.min(cap, Math.ceil(height));
      setState((prev) =>
        prev === null
          ? { height: next, animate: false }
          : prev.height === next
            ? prev
            : { height: next, animate: true },
      );
    };
    const measure = () => apply(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const box = entry.borderBoxSize[0];
      apply(box === undefined ? el.getBoundingClientRect().height : box.blockSize);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <motion.div
      initial={false}
      animate={{ height: state ? state.height : Math.round(remToPx(MAX_LIST_HEIGHT_REM)) }}
      transition={state?.animate ? spring.snappy : { duration: 0 }}
      className="max-h-80 scroll-py-1 overflow-x-hidden overflow-y-auto"
    >
      <div ref={innerRef} className="p-1">
        {children}
      </div>
    </motion.div>
  );
}

export function FilterChips({
  items,
  active,
  onSelect,
}: {
  readonly items: ReadonlyArray<ChipItem>;
  readonly active: string;
  readonly onSelect: (key: string) => void;
}) {
  return (
    <div
      onWheel={(event) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
          event.currentTarget.scrollLeft += event.deltaY;
        }
      }}
      className="relative flex items-center gap-0.5 overflow-x-auto px-1.5 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
            className={`relative flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-chip px-2 text-meta whitespace-nowrap outline-none transition-colors duration-100 active:scale-[0.98] focus-visible:shadow-focus ${
              selected
                ? "bg-fg/[0.09] text-fg not-focus-visible:shadow-[inset_0_0_0_1px_var(--color-edge)]"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg-secondary"
            }`}
          >
            <span className="relative z-10 inline-flex items-center gap-1">
              {item.brand && (
                <ProviderMarkLogo kind={item.brand} className="size-[0.8125rem] shrink-0" />
              )}
              <span>{item.label}</span>
              {item.count !== undefined && (
                <span className="font-mono text-[0.6875rem] text-fg-faint">{item.count}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
