import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  X as XIcon,
  GitBranch as GitBranchIcon,
} from "@mynaui/icons-react";
import type { AgentDelegation } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { markdownToPlainText } from "@scuttle/shared/markdownPlainText";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const EMPTY_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

const STATUS_DOT: Record<AgentDelegation["status"], string> = {
  queued: "bg-input",
  running: "bg-input",
  waiting_parent: "bg-input",
  needs_review: "bg-warning",
  completed: "bg-success",
  failed: "bg-danger",
  canceled: "bg-fg-muted/60",
};

const STATUS_TEXT: Record<AgentDelegation["status"], string> = {
  queued: "Queued",
  running: "Running",
  waiting_parent: "Waiting",
  needs_review: "Needs review",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
};

interface ThreadDelegationsBarProps {
  readonly threadId: ThreadId | string;
  readonly hideRunningCount?: boolean;
}

function ThreadDelegationCards({
  delegations,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
}) {
  const navigate = useNavigate();
  const threads = useWorkspaceSelector((s) => s.threads);
  const { cancelThreadDelegation } = useWorkspaceActions();
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));

  const handleCancel = async (delegationId: string) => {
    setCancelingId(delegationId);
    try {
      await cancelThreadDelegation(delegationId);
    } finally {
      setCancelingId(null);
    }
  };

  return (
    <div className="grid gap-1.5 border-t border-line p-2 sm:grid-cols-2">
      {delegations.map((d) => {
        const childThread = threadsById.get(d.childThreadId);
        const isActive = isDelegationActive(d);
        const preview = markdownToPlainText(d.resultSummary?.trim() || d.brief);
        return (
          <div
            key={d.id}
            className="flex flex-col gap-1.5 rounded-row border border-edge bg-raised/70 p-2.5"
          >
            <div className="flex items-start gap-2">
              <span className="mt-1 shrink-0">
                {isActive ? (
                  <DotSpinner
                    variant="working"
                    label={STATUS_TEXT[d.status]}
                    className="size-[0.8125rem] text-input"
                  />
                ) : (
                  <span
                    title={STATUS_TEXT[d.status]}
                    className={cn("block size-2 rounded-full", STATUS_DOT[d.status])}
                  />
                )}
              </span>
              <button
                type="button"
                tabIndex={0}
                onClick={() =>
                  void navigate({
                    to: "/threads/$threadId",
                    params: { threadId: d.childThreadId },
                  })
                }
                className="min-w-0 flex-1 cursor-pointer truncate text-left text-label font-medium text-fg outline-none hover:underline focus-visible:shadow-focus"
              >
                {d.title}
              </button>
              {isActive && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={cancelingId === d.id}
                  aria-label={`Cancel ${d.title}`}
                  onClick={() => void handleCancel(d.id)}
                  className="size-5 shrink-0 text-fg-muted hover:text-danger"
                >
                  <Icon icon={XIcon} className="size-[0.8125rem]" />
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-meta text-fg-muted">
              <span className="inline-flex h-5 items-center gap-1 rounded bg-fg/6 px-1.5 text-fg-secondary">
                <BrandLogo brand={d.modelSelection.providerKind} className="size-[0.6875rem]" />
                <span className="max-w-32 truncate">{d.modelSelection.model}</span>
              </span>
              <span className="inline-flex h-5 items-center rounded bg-fg/5 px-1.5">{d.role}</span>
              {childThread?.branch && (
                <span className="inline-flex h-5 items-center gap-0.5 truncate">
                  <Icon icon={GitBranchIcon} className="size-[0.8125rem] shrink-0" />
                  <span className="max-w-28 truncate">{childThread.branch}</span>
                </span>
              )}
              <span className="ml-auto inline-flex h-5 items-center tabular-nums">
                {d.bounceCount}/{d.maxBounces} bounces
              </span>
            </div>

            {preview.length > 0 && (
              <p className="line-clamp-2 text-meta text-fg-muted">{preview}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ThreadDelegationsBar({
  threadId,
  hideRunningCount = false,
}: ThreadDelegationsBarProps) {
  const delegations = useWorkspaceSelector(
    (s) => s.threadDelegations[threadId] ?? EMPTY_DELEGATIONS,
  );
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const { loadThreadDelegations } = useWorkspaceActions();
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    void loadThreadDelegations(threadId);
  }, [threadId, syncEpoch, loadThreadDelegations]);

  if (delegations.length === 0) return null;

  const activeCount = hideRunningCount ? 0 : delegations.filter(isDelegationActive).length;

  return (
    <div className="mb-3 rounded-card border border-line bg-panel/80">
      <button
        type="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left outline-none transition-colors hover:bg-fg/3 focus-visible:shadow-focus"
      >
        <Icon
          icon={expanded ? ChevronDownIcon : ChevronRightIcon}
          className="size-[0.9375rem] shrink-0 text-fg-muted"
        />
        <span className="text-label font-medium text-fg">Subagents</span>
        <span className="inline-flex h-[1.125rem] items-center rounded-full bg-fg/7 px-1.5 text-meta leading-none font-medium text-fg-secondary tabular-nums">
          {activeCount > 0 ? `${activeCount} running · ${delegations.length}` : delegations.length}
        </span>
      </button>

      {expanded && <ThreadDelegationCards delegations={delegations} />}
    </div>
  );
}
