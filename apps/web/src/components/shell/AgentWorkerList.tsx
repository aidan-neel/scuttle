import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { AgentDelegationStatus } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import {
  isWorkerActive,
  type SidebarWorker,
  visibleWorkerCount,
  WORKER_STATUS_LABEL,
} from "./agentWorkers.ts";
import { sidebarRowSurface } from "./sidebarRow.ts";

const STATUS_DOT: Record<AgentDelegationStatus, string> = {
  queued: "bg-input",
  running: "bg-input",
  waiting_parent: "bg-input",
  needs_review: "bg-warning",
  completed: "bg-success",
  failed: "bg-danger",
  canceled: "bg-fg-faint",
};

const STATUS_TEXT: Record<AgentDelegationStatus, string> = {
  queued: "text-input",
  running: "text-input",
  waiting_parent: "text-input",
  needs_review: "text-warning",
  completed: "text-fg-muted",
  failed: "text-danger",
  canceled: "text-fg-muted",
};

export const workerListId = (agentId: string) => `bot-workers-${agentId}`;

interface AgentWorkerListProps {
  readonly agentId: string;
  readonly agentName: string;
  readonly workers: ReadonlyArray<SidebarWorker>;
  readonly expanded: boolean;
  readonly showAll: boolean;
  readonly currentThreadId: string | null;
  readonly onToggle: () => void;
  readonly onShowAll: () => void;
  readonly onOpen: (threadId: string) => void;
  readonly onPrefetch: (threadId: string) => void;
}

export function AgentWorkerList({
  agentId,
  agentName,
  workers,
  expanded,
  showAll,
  currentThreadId,
  onToggle,
  onShowAll,
  onOpen,
  onPrefetch,
}: AgentWorkerListProps) {
  const activeCount = workers.filter(isWorkerActive).length;
  const visible = workers.slice(0, visibleWorkerCount(workers, showAll, currentThreadId));
  const hiddenCount = workers.length - visible.length;
  const listId = workerListId(agentId);

  return (
    <div className="mt-px ml-6 border-l border-edge pl-1.5">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={onToggle}
        className="flex h-6 w-full items-center gap-1.5 rounded-chip px-1.5 text-left text-meta text-fg-muted outline-none transition-colors duration-100 ease-out hover:text-fg-secondary focus-visible:shadow-focus"
      >
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-[0.8125rem] shrink-0 transition-transform duration-150 ease-out",
            expanded && "rotate-90",
          )}
        />
        <span className="sr-only">{agentName}</span>
        <span className="tabular-nums">
          {workers.length} {workers.length === 1 ? "worker" : "workers"}
        </span>
        {activeCount > 0 && (
          <span className="font-medium text-input tabular-nums">· {activeCount} active</span>
        )}
      </button>
      {expanded && (
        <ul id={listId} aria-label={`${agentName} workers`} className="flex flex-col gap-px">
          {visible.map((worker) => {
            const isCurrent = worker.threadId === currentThreadId;
            const statusLabel = WORKER_STATUS_LABEL[worker.status];
            return (
              <li key={worker.threadId}>
                <button
                  type="button"
                  data-worker-thread-id={worker.threadId}
                  aria-current={isCurrent ? "page" : undefined}
                  title={worker.key === null ? worker.title : `${worker.key} · ${worker.title}`}
                  onClick={() => onOpen(worker.threadId)}
                  onMouseEnter={() => onPrefetch(worker.threadId)}
                  onFocus={() => onPrefetch(worker.threadId)}
                  className={cn(
                    "flex h-7 w-full items-center gap-2 rounded-chip px-1.5 text-left text-label outline-none focus-visible:shadow-(--shadow-focus)",
                    sidebarRowSurface(isCurrent),
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[worker.status])}
                  />
                  <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                    {worker.key !== null && (
                      <span className="shrink-0 font-medium text-fg">{worker.key}</span>
                    )}
                    <span
                      className={cn(
                        "min-w-0 truncate",
                        worker.key === null ? "font-medium text-fg" : "text-fg-muted",
                      )}
                    >
                      {worker.title}
                    </span>
                  </span>
                  <span
                    className={cn("shrink-0 text-meta font-medium", STATUS_TEXT[worker.status])}
                  >
                    {statusLabel}
                  </span>
                </button>
              </li>
            );
          })}
          {hiddenCount > 0 && (
            <li>
              <button
                type="button"
                onClick={onShowAll}
                className="flex h-6 w-full items-center rounded-chip px-1.5 text-left text-meta text-fg-muted outline-none transition-colors duration-100 ease-out hover:text-fg-secondary focus-visible:shadow-focus"
              >
                Show {hiddenCount} more
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
