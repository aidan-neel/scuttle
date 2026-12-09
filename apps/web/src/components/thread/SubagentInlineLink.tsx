import {
  Circle as CircleIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
} from "@mynaui/icons-react";
import {
  type AgentDelegation,
  type DelegationLink,
  isActiveDelegationStatus,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import {
  crewKeyLabel,
  findDelegationForThread,
  findParentAgent,
  formatLocation,
} from "@/components/agents/crewModel.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { markdownToPlainText } from "@scuttle/shared/markdownPlainText";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { HoverCard, LINK_CLASS } from "./HoverCard.tsx";
import { delegationFace } from "./crew/useCrew.ts";

type SubagentStatus = AgentDelegation["status"] | "thread-running" | "thread-error" | "idle";

const STATUS_META: Record<SubagentStatus, { readonly label: string; readonly dot: string }> = {
  queued: { label: "Queued", dot: "bg-input" },
  running: { label: "Running", dot: "bg-input" },
  waiting_parent: { label: "Waiting", dot: "bg-input" },
  needs_review: { label: "Needs review", dot: "bg-warning" },
  completed: { label: "Finished", dot: "bg-success" },
  failed: { label: "Failed", dot: "bg-danger" },
  canceled: { label: "Canceled", dot: "bg-fg-faint" },
  "thread-running": { label: "Running", dot: "bg-input" },
  "thread-error": { label: "Error", dot: "bg-danger" },
  idle: { label: "Idle", dot: "bg-fg-faint" },
};

/** A face as tall as the text's capitals plus a hair, centred on the capitals rather than the x-height. */
const INLINE_FACE = "mr-[0.25em] inline-block size-[1.0625em] align-[-0.18em]";
const MAX_NESTED_ROWS = 3;

const NO_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

const isRunningStatus = (status: SubagentStatus) =>
  status === "thread-running" || isActiveDelegationStatus(status);

function StatusIndicator({ status }: { readonly status: SubagentStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-meta text-fg-muted">
      {isRunningStatus(status) ? (
        <DotSpinner variant="working" label={meta.label} className="size-3 text-input" />
      ) : (
        <span aria-hidden className={cn("size-1.5 rounded-full", meta.dot)} />
      )}
      {meta.label}
    </span>
  );
}

function MetaItem({ icon, children }: { readonly icon: ReactNode; readonly children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function SubagentInlineLink({
  threadId,
  label,
  glyph = "face",
}: {
  readonly threadId: string;
  readonly label?: ReactNode;
  readonly glyph?: "face" | "none";
}) {
  const navigate = useNavigate();
  // Each selector returns a stored object, so an event about another thread leaves this link alone.
  const thread = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const delegation = useWorkspaceSelector((s) =>
    findDelegationForThread(threadId, s.threadDelegations, s.agentWork),
  );
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const ownAgent = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === threadId),
  );
  const nested = useWorkspaceSelector((s) => s.threadDelegations[threadId] ?? NO_DELEGATIONS);
  const loading = useWorkspaceSelector((s) => s.loading || s.delegationLinksEpoch === null);

  const link: DelegationLink | undefined = links.find((l) => l.childThreadId === threadId);
  const parent = useWorkspaceSelector((s) =>
    findParentAgent(s.agents, {
      agentId: delegation?.agentId,
      parentThreadId: delegation?.parentThreadId ?? link?.parentThreadId,
    }),
  );
  const status: SubagentStatus =
    delegation?.status ??
    link?.status ??
    (thread?.status.kind === "running"
      ? "thread-running"
      : thread?.status.kind === "error"
        ? "thread-error"
        : "idle");
  const source = delegation ?? link;
  const title = source?.title ?? thread?.title ?? "Thread";
  const key = source === undefined ? (thread?.title ?? "Thread") : crewKeyLabel(source);
  const face = delegationFace({ key: source?.key, childThreadId: threadId }, ownAgent);
  const providerKind =
    delegation?.modelSelection.providerKind ?? thread?.modelSelection.providerKind;
  const model = delegation?.modelSelection.model ?? link?.model ?? thread?.modelSelection.model;
  const projectName = thread?.projectName ?? parent?.projectName;
  const nestedOwn = nested.filter((d) => d.parentThreadId === threadId);
  const nestedFallback = links.filter((l) => l.parentThreadId === threadId);
  const nestedRows: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly model: string;
  }> =
    nestedOwn.length > 0
      ? nestedOwn.map((d) => ({ id: d.id, title: d.title, model: d.modelSelection.model }))
      : nestedFallback.map((l) => ({ id: l.delegationId, title: l.title, model: l.model }));
  const preview = markdownToPlainText(
    delegation?.resultSummary ?? delegation?.brief ?? thread?.activeSummary ?? "",
  );

  const go = (event: MouseEvent) => {
    event.preventDefault();
    void navigate({ to: "/threads/$threadId", params: { threadId } });
  };
  const trigger = (
    <a
      href={`/threads/${threadId}`}
      tabIndex={0}
      onClick={go}
      className={cn(LINK_CLASS, "font-medium whitespace-nowrap")}
    >
      {glyph === "face" && (
        <BotIdenticon
          avatar={face.avatar}
          seed={face.avatarSeed}
          size="sm"
          mood={isRunningStatus(status) ? "working" : "idle"}
          still
          label={
            isRunningStatus(status) || status === "canceled" ? STATUS_META[status].label : undefined
          }
          className={INLINE_FACE}
        />
      )}
      {label ?? key}
    </a>
  );

  if (source === undefined && thread === undefined) {
    return (
      <HoverCard trigger={trigger}>
        <p className="text-meta text-fg-muted">
          {loading ? "Loading details…" : "Thread not found. It may have been deleted."}
        </p>
      </HoverCard>
    );
  }

  return (
    <HoverCard side="bottom" className="w-[min(24rem,calc(100vw-1.5rem))]" trigger={trigger}>
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-meta text-fg-muted">
          {parent !== undefined && (
            <BotIdenticon avatar={botAvatarFor(parent)} size="sm" className="size-3.5" />
          )}
          <Icon icon={CircleIcon} className="size-[0.8125rem] shrink-0" />
          <span className="truncate font-mono text-[0.6875rem] tracking-tight">{key}</span>
          <StatusIndicator status={status} />
        </div>
        <p className="line-clamp-2 text-body leading-snug font-semibold text-fg">{title}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-fg-muted">
          {projectName !== undefined && (
            <MetaItem icon={<Icon icon={FolderIcon} className="size-[0.8125rem] shrink-0" />}>
              {projectName}
            </MetaItem>
          )}
          {thread !== undefined && (
            <MetaItem
              icon={
                <Icon
                  icon={thread.runtime === "worktree" ? GitBranchIcon : MonitorIcon}
                  className="size-[0.8125rem] shrink-0"
                />
              }
            >
              {formatLocation(thread.runtime)}
              {thread.branch.length > 0 && (
                <span className="ml-1 font-mono text-[0.6875rem]">{thread.branch}</span>
              )}
            </MetaItem>
          )}
          {model !== undefined && (
            <MetaItem
              icon={
                providerKind === undefined ? null : (
                  <BrandLogo brand={providerKind} className="size-[0.75rem] shrink-0" />
                )
              }
            >
              {model}
            </MetaItem>
          )}
        </div>
        {(nestedRows.length > 0 || preview.length > 0) && (
          <div className="border-t border-edge pt-2">
            {nestedRows.length > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="text-meta font-medium text-fg-secondary">
                  Subagents <span className="text-fg-muted tabular-nums">{nestedRows.length}</span>
                </span>
                {nestedRows.slice(0, MAX_NESTED_ROWS).map((row) => (
                  <div key={row.id} className="flex min-w-0 items-center gap-1.5 text-meta">
                    <Icon icon={CircleIcon} className="size-3 shrink-0 text-fg-faint" />
                    <span className="min-w-0 flex-1 truncate text-fg">{row.title}</span>
                    <span className="shrink-0 truncate text-fg-muted">{row.model}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="line-clamp-2 text-meta leading-normal text-fg-muted">{preview}</p>
            )}
          </div>
        )}
      </div>
    </HoverCard>
  );
}
