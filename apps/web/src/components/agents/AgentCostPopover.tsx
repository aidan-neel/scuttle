import { Popover } from "@base-ui/react/popover";
import { useNavigate } from "@tanstack/react-router";
import type { AgentDelegation, Thread } from "@scuttle/contracts";
import { type ReactNode, type RefObject, useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type AgentCost, formatUsd, summarizeAgentCost } from "./agentCost.ts";
import { WorkerFace } from "./WorkerFace.tsx";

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
            aria-label="Agent cost breakdown"
            finalFocus={anchor}
            className={cn(POPUP_SURFACE_CLASS, "w-[min(24rem,calc(100vw-1.5rem))]")}
          >
            <CostBreakdown source={source} onClose={() => onOpenChange(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type CostView = "threads" | "models";

function CostBreakdown({
  source,
  onClose,
}: {
  readonly source: AgentCostSource;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const cost = useAgentCost(source);
  const [view, setView] = useState<CostView>("threads");

  const openThread = (threadId: Thread["id"]) => {
    onClose();
    void navigate({ to: "/threads/$threadId", params: { threadId } });
  };

  return (
    <>
      <div className="flex items-start justify-between gap-4 px-4 pt-3.5 pb-2">
        <div className="min-w-0">
          <p className="text-[1.375rem] leading-7 font-medium tracking-tight text-fg">
            {cost.totalLabel}
          </p>
          <p className="text-label text-fg-muted">
            Estimated for {cost.threadCount} {cost.threadCount === 1 ? "thread" : "threads"}
          </p>
        </div>
        <SegmentedControl
          label="Show cost by"
          value={view}
          options={[
            { value: "threads", label: "Threads" },
            { value: "models", label: "Models" },
          ]}
          onValueChange={setView}
        />
      </div>

      <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5 pt-0">
        {view === "threads"
          ? cost.byThread.map(({ id, label, costUsd, look, threadId }) => (
              <CostRow
                key={id}
                mark={<WorkerFace look={look} size="row" />}
                label={label}
                costUsd={costUsd}
                totalUsd={cost.totalUsd}
                {...(threadId === undefined ? {} : { onOpen: () => openThread(threadId) })}
              />
            ))
          : cost.byModel.map(({ id, label, subtitle, costUsd, providerKind }) => (
              <CostRow
                key={id}
                mark={<BrandLogo brand={providerKind} className="size-4" />}
                label={label}
                detail={subtitle}
                costUsd={costUsd}
                totalUsd={cost.totalUsd}
              />
            ))}
      </ul>
    </>
  );
}

const ROW_CLASS = "flex h-9 w-full items-center gap-2.5 rounded-row px-2.5 text-left text-label";

function CostRow({
  mark,
  label,
  detail,
  costUsd,
  totalUsd,
  onOpen,
}: {
  readonly mark: ReactNode;
  readonly label: string;
  readonly detail?: string;
  readonly costUsd: number;
  readonly totalUsd: number;
  readonly onOpen?: () => void;
}) {
  const share = totalUsd > 0 ? costUsd / totalUsd : 0;
  const cells = (
    <>
      <span className="grid size-5 shrink-0 place-items-center">{mark}</span>
      <span className="min-w-0 truncate text-fg">{label}</span>
      {detail !== undefined && <span className="shrink-0 text-fg-muted">{detail}</span>}
      <span aria-hidden className="ml-auto h-1 w-10 shrink-0 overflow-hidden rounded-full bg-fg/8">
        <span
          data-cost-share=""
          style={{ width: `${share * 100}%` }}
          className="block h-full rounded-full bg-fg-muted"
        />
      </span>
      <span className="min-w-12 shrink-0 text-right text-fg-secondary tabular-nums">
        {formatUsd(costUsd)}
      </span>
    </>
  );

  return (
    <li>
      {onOpen === undefined ? (
        <div className={ROW_CLASS}>{cells}</div>
      ) : (
        <button
          type="button"
          tabIndex={0}
          onClick={onOpen}
          className={cn(
            ROW_CLASS,
            "cursor-pointer outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)]",
          )}
        >
          {cells}
        </button>
      )}
    </li>
  );
}
