import { queuedLabel } from "@/lib/agentStatus.ts";
import type { Agent, AgentDelegationStatus, Thread } from "@scuttle/contracts";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { WorkerMachine } from "@/components/thread/crew/WorkerMachine.tsx";
import { useNavigate } from "@tanstack/react-router";
import {
  DialogBody,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { cn } from "@/lib/utils";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import {
  type AgentWorker,
  formatWorkerCost,
  isWorkerActive,
  useAgentWorkers,
  useThreadWorkers,
  WORKER_STATUS_LABEL,
} from "./agentWorkers.ts";

const STATUS_CLASS: Record<AgentDelegationStatus, string> = {
  queued: "bg-input/12 text-input",
  running: "bg-input/12 text-input",
  waiting_parent: "bg-input/12 text-input",
  needs_review: "bg-warning/12 text-warning",
  completed: "bg-success/12 text-success",
  failed: "bg-danger/12 text-danger",
  canceled: "bg-fg/6 text-fg-muted",
};

const countLabel = (workers: ReadonlyArray<AgentWorker>): string => {
  const active = workers.filter((w) => w.status !== "queued" && isWorkerActive(w)).length;
  const total = `${workers.length} ${workers.length === 1 ? "worker" : "workers"}`;
  return active > 0 ? `${total} Â· ${active} active` : total;
};

interface AgentWorkersDialogProps {
  readonly ownerName: string;
  readonly workers: ReadonlyArray<AgentWorker>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onPrefetchWorker?: (threadId: string) => void;
}

export function AgentWorkersDialog({
  ownerName,
  workers,
  open,
  onOpenChange,
  onOpenWorker,
  onPrefetchWorker,
}: AgentWorkersDialogProps) {
  const openWorker = (threadId: string) => {
    onOpenChange(false);
    onOpenWorker(threadId);
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      className="top-[15vh] max-h-[calc(85vh-1.5rem)] w-[min(34rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <header className="flex shrink-0 flex-col gap-0.5 border-b border-dialog-line px-5 pt-4 pb-3.5">
        <DialogTitle className="truncate pr-8">{ownerName} workers</DialogTitle>
        <p className="text-label text-fg-muted tabular-nums">{countLabel(workers)}</p>
      </header>
      <DialogBody>
        {workers.length === 0 ? (
          <p className="px-5 py-8 text-center text-label text-fg-muted">
            {ownerName} has not started any workers yet.
          </p>
        ) : (
          <ul aria-label={`${ownerName} workers`} className="flex flex-col gap-px p-1.5">
            {workers.map((worker) => (
              <li key={worker.threadId}>
                <button
                  type="button"
                  tabIndex={0}
                  data-worker-thread-id={worker.threadId}
                  onClick={() => openWorker(worker.threadId)}
                  onMouseEnter={() => !worker.remote && onPrefetchWorker?.(worker.threadId)}
                  onFocus={() => !worker.remote && onPrefetchWorker?.(worker.threadId)}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 rounded-row px-3 py-2 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-fg/5 focus-visible:shadow-(--shadow-focus)"
                >
                  <span className="flex min-w-0 flex-col gap-0.5 max-sm:contents">
                    <span className="flex min-w-0 items-baseline gap-1.5 text-body max-sm:col-span-full">
                      {worker.key !== null && (
                        <span className="shrink-0 font-medium text-fg tabular-nums">
                          {worker.key}
                        </span>
                      )}
                      <span
                        className={cn(
                          "min-w-0 truncate max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:wrap-anywhere",
                          worker.key === null ? "font-medium text-fg" : "text-fg-secondary",
                        )}
                      >
                        {worker.title}
                      </span>
                    </span>
                    <span className="truncate text-meta text-fg-muted" title={worker.model}>
                      {worker.modelLabel}
                      <WorkerMachine remote={worker.remote} />
                    </span>
                  </span>
                  <span className="text-right text-label text-fg-muted tabular-nums sm:min-w-14">
                    {formatWorkerCost(worker.costUsd)}
                  </span>
                  <span
                    className={cn(
                      "w-16 shrink-0 rounded-chip py-0.5 text-center text-meta font-medium",
                      STATUS_CLASS[worker.status],
                    )}
                  >
                    {worker.status === "queued"
                      ? queuedLabel(worker.queue?.position)
                      : WORKER_STATUS_LABEL[worker.status]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogBody>
    </DialogShell>
  );
}

interface WorkersModalProps {
  readonly ownerName: string;
  readonly workers: ReadonlyArray<AgentWorker>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

function WorkersModal(props: WorkersModalProps) {
  const { loadThreadDetail } = useWorkspaceActions();
  const navigate = useNavigate();

  return (
    <AgentWorkersDialog
      {...props}
      onOpenWorker={(threadId) => {
        const remote = props.workers.find((worker) => worker.threadId === threadId)?.remote;
        void navigate(threadLocation(remote?.threadId ?? threadId));
      }}
      onPrefetchWorker={(threadId) => void loadThreadDetail(threadId).catch(() => undefined)}
    />
  );
}

interface AgentWorkersModalProps {
  readonly agent: Pick<Agent, "id" | "name" | "primaryThreadId">;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function AgentWorkersModal({ agent, open, onOpenChange }: AgentWorkersModalProps) {
  const workers = useAgentWorkers(agent);

  return (
    <WorkersModal
      ownerName={agent.name}
      workers={workers}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}

interface ThreadWorkersModalProps {
  readonly thread: Pick<Thread, "id" | "title">;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function ThreadWorkersModal({ thread, open, onOpenChange }: ThreadWorkersModalProps) {
  const workers = useThreadWorkers(thread.id);

  return (
    <WorkersModal
      ownerName={thread.title}
      workers={workers}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
}
