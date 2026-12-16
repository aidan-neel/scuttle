import { GitBranch as GitBranchIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import type { AgentDelegation, Thread, ThreadTurn } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import {
  briefNeedsCollapse,
  crewKeyLabel,
  findDelegationForThread,
  findParentAgent,
  formatLocation,
  workerSpendLabel,
} from "@/components/agents/crewModel.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { WorkerMachine } from "./crew/WorkerMachine.tsx";
import { MarkdownView } from "./MarkdownView.tsx";

const STATUS_LABEL: Record<AgentDelegation["status"], string> = {
  queued: "Queued to resume",
  running: "Running",
  waiting_parent: "Waiting on agent",
  needs_review: "Needs review",
  completed: "Finished",
  failed: "Failed",
  canceled: "Canceled",
};

/** `pending` holds a worker's page back so the brief card never pushes loaded turns down. */
export const useCrewDelegation = (
  threadId: string,
): { readonly delegation: AgentDelegation | undefined; readonly pending: boolean } => {
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const linksLoaded = useWorkspaceSelector((s) => s.delegationLinksEpoch !== null);
  const { loadDelegationLinks, loadThreadDelegations } = useWorkspaceActions();
  const [settled, setSettled] = useState<string | null>(null);
  const delegation = findDelegationForThread(threadId, threadDelegations, agentWork);
  const parent = links.find((link) => link.childThreadId === threadId)?.parentThreadId ?? null;
  const missing = delegation === undefined;

  useEffect(() => {
    if (!missing) return;
    let active = true;
    const load = async () => {
      const parentId =
        parent ??
        (await loadDelegationLinks()).find((link) => link.childThreadId === threadId)
          ?.parentThreadId;
      if (parentId !== undefined) await loadThreadDelegations(parentId);
    };
    void load()
      .catch(() => undefined)
      .finally(() => {
        if (active) setSettled(threadId);
      });
    return () => {
      active = false;
    };
  }, [threadId, missing, parent, loadDelegationLinks, loadThreadDelegations]);

  const expected = !linksLoaded || parent !== null;
  return { delegation, pending: missing && expected && settled !== threadId };
};

export const briefTurnId = (
  turns: ReadonlyArray<Pick<ThreadTurn, "id" | "origin" | "userMessage">>,
  delegation: Pick<AgentDelegation, "brief"> | undefined,
): string | null => {
  const first = turns[0];
  if (first === undefined || delegation === undefined || first.origin === "system") return null;
  const probe = delegation.brief.trim().slice(0, 120);
  return probe.length > 0 && first.userMessage.includes(probe) ? first.id : null;
};

export function CrewBriefCard({
  thread,
  delegation,
}: {
  readonly thread: Thread;
  readonly delegation: AgentDelegation;
}) {
  const navigate = useNavigate();
  const target = useWorkspaceTarget();
  const agents = useWorkspaceSelector((s) => s.agents);
  const parent = findParentAgent(agents, delegation);
  const [expanded, setExpanded] = useState(false);
  const brief = delegation.brief.trim();
  const collapsible = briefNeedsCollapse(brief);
  const collapsed = collapsible && !expanded;
  const { model, providerKind } = delegation.modelSelection;
  const spend = workerSpendLabel(thread.costUsd);

  return (
    <section aria-label="Brief" className="mb-8 flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 text-label">
        {parent !== undefined && (
          <button
            type="button"
            tabIndex={0}
            onClick={() => {
              if (target.kind === "remote") {
                void navigate(threadLocation(parent.primaryThreadId, target.environmentId));
                return;
              }
              void navigate({ to: "/bots/$agentId", params: { agentId: parent.id } });
            }}
            className="inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-chip outline-none focus-visible:shadow-focus"
          >
            <BotIdenticon avatar={botAvatarFor(parent)} size="md" />
            <span className="truncate font-medium text-fg hover:underline">{parent.name}</span>
          </button>
        )}
        <span className="shrink-0 text-meta text-fg-muted tabular-nums">
          {formatClockTime(delegation.createdAt)}
        </span>
        <span className="ml-auto shrink-0 font-mono text-meta text-fg-muted">
          {crewKeyLabel(delegation)}
        </span>
      </div>
      <div className="rounded-canvas bg-bubble px-3.5 py-3">
        <h2 className="text-body leading-snug font-semibold text-fg">{delegation.title}</h2>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-fg-muted">
          <span className="inline-flex min-w-0 items-center gap-1">
            <BrandLogo brand={providerKind} className="size-3 shrink-0" />
            <span className="truncate">{model}</span>
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <Icon
              icon={thread.runtime === "worktree" ? GitBranchIcon : MonitorIcon}
              className="size-[0.8125rem] shrink-0"
            />
            {formatLocation(thread.runtime)}
            <span className="truncate font-mono text-[0.6875rem]">{thread.branch}</span>
          </span>
          <WorkerMachine remote={delegation.remote} />
          {spend !== null && (
            <span className="shrink-0 tabular-nums" title="Worker spend">
              {spend}
            </span>
          )}
          <span className="ml-auto shrink-0">{STATUS_LABEL[delegation.status]}</span>
        </div>
        {brief.length > 0 && (
          <div
            className={cn(
              "mt-2.5 border-t border-edge pt-2.5 text-[0.875rem] text-fg-secondary",
              collapsed &&
                "max-h-[4.5lh] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_55%,transparent)]",
            )}
          >
            <MarkdownView content={brief} />
          </div>
        )}
        {collapsible && (
          <button
            type="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="mt-1.5 cursor-pointer text-label font-medium text-input outline-none hover:underline focus-visible:shadow-focus"
          >
            {expanded ? "Show less" : "Show more"}
          </button>
        )}
      </div>
    </section>
  );
}
