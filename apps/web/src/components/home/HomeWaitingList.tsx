import type { Agent, AgentIssue, PendingApproval, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { issueSearchParam } from "@/components/issues/issueSheetModel.ts";
import { approvalActions } from "@/components/thread/approvalOptions.ts";
import { isQuestionApproval } from "@/components/thread/questionModel.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const MAX_WAITING_ITEMS = 4;

interface HomeWaitingListProps {
  readonly leadAgent: Agent | undefined;
}

const findPendingPermission = (
  turns: ReadonlyArray<{ readonly approvals: ReadonlyArray<PendingApproval> }>,
): PendingApproval | null => {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn === undefined) continue;
    for (let j = turn.approvals.length - 1; j >= 0; j--) {
      const approval = turn.approvals[j];
      if (
        approval !== undefined &&
        approval.status === "pending" &&
        !isQuestionApproval(approval)
      ) {
        return approval;
      }
    }
  }
  return null;
};

export function HomeWaitingList({ leadAgent }: HomeWaitingListProps) {
  const navigate = useNavigate();
  const threads = useWorkspaceSelector((s) => s.threads);
  const agents = useWorkspaceSelector((s) => s.agents);
  const issues = useWorkspaceSelector((s) => s.issues);
  const threadDetails = useWorkspaceSelector((s) => s.threadDetails);
  const { loadThreadDetail, respondApproval } = useWorkspaceActions();
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());

  const waitingThreads = threads.filter(
    (t) => t.settledAt === undefined && t.status.kind === "needs-input",
  );
  const waitingIssues = issues.filter((issue) => issue.state === "needs_you");

  const missingThreadIds = waitingThreads
    .slice(0, MAX_WAITING_ITEMS)
    .filter((t) => threadDetails[t.id] === undefined)
    .map((t) => t.id);

  useEffect(() => {
    for (const id of missingThreadIds) {
      void loadThreadDetail(id).catch(() => undefined);
    }
  }, [missingThreadIds.join(","), loadThreadDetail]);

  const totalCount = waitingThreads.length + waitingIssues.length;
  if (totalCount === 0) return null;

  const agentByPrimaryThread = new Map(agents.map((a) => [a.primaryThreadId, a] as const));
  const agentById = new Map(agents.map((a) => [a.id, a] as const));

  const visibleThreads = waitingThreads.slice(0, MAX_WAITING_ITEMS);
  const remainingSlots = Math.max(0, MAX_WAITING_ITEMS - visibleThreads.length);
  const visibleIssues = waitingIssues.slice(0, remainingSlots);

  const openThread = (thread: Thread, owner: Agent | undefined) => {
    void navigate(
      owner !== undefined && owner.primaryThreadId === thread.id
        ? { to: "/bots/$agentId", params: { agentId: owner.id } }
        : threadDestination(thread),
    );
  };

  const openIssue = (issue: AgentIssue) => {
    void navigate({
      to: "/issues",
      search: { issue: issueSearchParam(issue, issues) },
    });
  };

  const respond = (threadId: string, approvalId: string, optionId: string) => {
    if (busyIds.has(approvalId)) return;
    setBusyIds((prev) => new Set(prev).add(approvalId));
    void respondApproval(threadId, approvalId, { optionId })
      .catch(() => undefined)
      .finally(() => {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(approvalId);
          return next;
        });
      });
  };

  return (
    <div aria-label="Waiting on you" className="mt-6 flex flex-col gap-1">
      {visibleThreads.map((thread) => {
        const owner = agentByPrimaryThread.get(thread.id) ?? leadAgent;
        const detail = threadDetails[thread.id];
        const pending = detail !== undefined ? findPendingPermission(detail.turns) : null;
        const actions = pending !== null ? approvalActions(pending.options) : [];
        const approveOption = actions.find((a) => a.role === "approve")?.option;
        const denyOption = actions.find((a) => a.role === "deny")?.option;
        const busy = pending !== null && busyIds.has(pending.id);
        const label = pending?.title ?? thread.title;

        return (
          <div
            key={thread.id}
            className="flex min-h-11 items-center gap-3 rounded-card px-2 py-1.5 transition-colors duration-(--dur-hover) hover:bg-fg/4"
          >
            {owner !== undefined ? (
              <BotIdenticon
                avatar={botAvatarFor(owner)}
                size="sm"
                mood="waiting"
                className="size-5 shrink-0"
              />
            ) : (
              <span aria-hidden className="size-2 shrink-0 rotate-45 rounded-[1px] bg-attention" />
            )}
            <button
              type="button"
              tabIndex={0}
              onClick={() => openThread(thread, owner)}
              className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-[0.875rem] font-medium text-fg outline-none focus-visible:shadow-focus"
            >
              {label}
            </button>
            {pending !== null && approveOption !== undefined ? (
              <div className="flex shrink-0 items-center gap-1.5">
                {denyOption !== undefined && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => respond(thread.id, pending.id, denyOption.id)}
                  >
                    Skip
                  </Button>
                )}
                <Button
                  type="button"
                  variant="keycap"
                  size="sm"
                  disabled={busy}
                  onClick={() => respond(thread.id, pending.id, approveOption.id)}
                >
                  Allow
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => openThread(thread, owner)}
              >
                Review
              </Button>
            )}
          </div>
        );
      })}

      {visibleIssues.map((issue) => {
        const owner = agentById.get(issue.agentId) ?? leadAgent;
        return (
          <div
            key={issue.id}
            className="flex min-h-11 items-center gap-3 rounded-card px-2 py-1.5 transition-colors duration-(--dur-hover) hover:bg-fg/4"
          >
            {owner !== undefined ? (
              <BotIdenticon
                avatar={botAvatarFor(owner)}
                size="sm"
                mood="waiting"
                className="size-5 shrink-0"
              />
            ) : (
              <span aria-hidden className="size-2 shrink-0 rotate-45 rounded-[1px] bg-attention" />
            )}
            <button
              type="button"
              tabIndex={0}
              onClick={() => openIssue(issue)}
              className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-[0.875rem] font-medium text-fg outline-none focus-visible:shadow-focus"
            >
              {issue.title}
            </button>
            <Button type="button" variant="secondary" size="sm" onClick={() => openIssue(issue)}>
              Review
            </Button>
          </div>
        );
      })}
    </div>
  );
}
