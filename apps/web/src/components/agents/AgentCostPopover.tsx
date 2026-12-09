import { Popover } from "@base-ui/react/popover";
import { useNavigate } from "@tanstack/react-router";
import type { AgentDelegation, Thread } from "@scuttle/contracts";
import { type RefObject, useState } from "react";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type AgentCost, formatUsd, summarizeAgentCost } from "./agentCost.ts";

const POPUP_CLASS =
  "w-[min(23rem,calc(100vw-1.5rem))] origin-(--transform-origin) rounded-canvas bg-menu p-3 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

type CostTab = "thread" | "model";

export interface AgentCostSource {
  readonly primaryThread: Thread;
  readonly delegations: ReadonlyArray<AgentDelegation>;
}

/** Sums a bot's crew spend. Call it only from UI that is open, so a closed menu never pays for it. */
export function useAgentCost({ primaryThread, delegations }: AgentCostSource): AgentCost {
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const providers = useWorkspaceSelector((s) => s.providers);

  return summarizeAgentCost({ primaryThread, delegations, links, agents, threads, providers });
}

interface AgentCostPopoverProps extends AgentCostSource {
  readonly anchor: RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AgentCostPopover({ anchor, open, onOpenChange, ...source }: AgentCostPopoverProps) {
  const [tab, setTab] = useState<CostTab>("thread");

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          sideOffset={6}
          align="end"
          className="z-50 outline-none"
        >
          <Popover.Popup
            aria-label="Bot cost breakdown"
            finalFocus={anchor}
            className={POPUP_CLASS}
          >
            <CostBreakdown
              source={source}
              tab={tab}
              onTabChange={setTab}
              onClose={() => onOpenChange(false)}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CostBreakdown({
  source,
  tab,
  onTabChange,
  onClose,
}: {
  readonly source: AgentCostSource;
  readonly tab: CostTab;
  readonly onTabChange: (tab: CostTab) => void;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const cost = useAgentCost(source);
  const activeEntries = tab === "thread" ? cost.byThread : cost.byModel;
  const barEntries = activeEntries.filter((entry) => entry.costUsd > 0);

  return (
    <>
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <p className="text-[1.1875rem] leading-tight font-semibold text-fg tabular-nums">
            {cost.totalLabel}
          </p>
          <p className="mt-0.5 text-meta text-fg-muted">Estimated spend</p>
        </div>
        <span className="text-meta text-fg-muted tabular-nums">
          {cost.threadCount} {cost.threadCount === 1 ? "thread" : "threads"}
        </span>
      </div>

      <div className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-fg/8">
        {cost.totalUsd > 0 &&
          barEntries.map((entry) => (
            <span
              key={entry.id}
              style={{
                width: `${Math.max(2, (entry.costUsd / cost.totalUsd) * 100)}%`,
                backgroundColor: entry.color,
              }}
              className="h-full rounded-[1px]"
            />
          ))}
      </div>

      <div
        role="tablist"
        aria-label="Cost view"
        className="relative mt-3 grid grid-cols-2 rounded-control bg-canvas p-0.5 shadow-[inset_0_0_0_1px_var(--color-line)]"
      >
        <HorizontalSlidingIndicator
          activeKey={tab}
          className="rounded-[5px] bg-selected shadow-raised"
        />
        {(
          [
            { id: "thread", label: "By thread" },
            { id: "model", label: "Models and runtimes" },
          ] as const
        ).map((item) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              tabIndex={0}
              role="tab"
              aria-selected={selected}
              onClick={() => onTabChange(item.id)}
              className={cn(
                "relative h-7 cursor-pointer rounded-[5px] px-2 text-label font-medium outline-none transition-colors duration-100 active:scale-[0.98] focus-visible:shadow-focus",
                selected ? "text-fg" : "text-fg-muted hover:text-fg",
              )}
            >
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </div>

      <ul className="mt-2.5 flex max-h-72 flex-col gap-0.5 overflow-y-auto overscroll-contain pr-0.5">
        {activeEntries.map((entry) => {
          const { threadId } = entry;
          const rowBody = (
            <>
              <span
                aria-hidden
                style={{
                  backgroundColor: entry.costUsd > 0 ? entry.color : "rgb(255 255 255 / 22%)",
                }}
                className="size-2 shrink-0 rounded-full"
              />
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                <span className="truncate text-label text-fg">{entry.label}</span>
                {entry.subtitle !== undefined && (
                  <span className="shrink-0 text-meta text-fg-faint">{entry.subtitle}</span>
                )}
              </span>
              <span className="shrink-0 text-right text-label text-fg-secondary tabular-nums">
                {formatUsd(entry.costUsd)}
              </span>
            </>
          );

          return (
            <li key={entry.id}>
              {threadId !== undefined ? (
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => {
                    onClose();
                    void navigate({
                      to: "/threads/$threadId",
                      params: { threadId },
                    });
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-chip px-1.5 text-left outline-none transition-colors hover:bg-(--wash) focus-visible:shadow-focus"
                >
                  {rowBody}
                </button>
              ) : (
                <div className="flex h-8 items-center gap-2 rounded-chip px-1.5">{rowBody}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
