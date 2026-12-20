import { queuedLabel } from "@/lib/agentStatus.ts";
import { Circle as CircleIcon } from "@mynaui/icons-react";
import {
  type AgentDelegation,
  type DelegationLink,
  isActiveDelegationStatus,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { use, type MouseEvent, type ReactNode } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import {
  crewKeyLabel,
  findDelegationForThread,
  findParentAgent,
} from "@/components/agents/crewModel.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { formatLiveElapsed } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { threadHref } from "./entityLinks.ts";
import { HoverCard, LINK_CLASS } from "./HoverCard.tsx";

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

const MAX_NESTED_ROWS = 3;

const NO_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

const isRunningStatus = (status: SubagentStatus) =>
  status === "thread-running" || (status !== "queued" && isActiveDelegationStatus(status));

function StatusIndicator({
  status,
  position,
}: {
  readonly status: SubagentStatus;
  readonly position: number | undefined;
}) {
  const meta = STATUS_META[status];
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-meta text-fg-muted">
      {isRunningStatus(status) ? (
        <DotSpinner variant="working" label={meta.label} className="size-3 text-input" />
      ) : (
        <span aria-hidden className={cn("size-1.5 rounded-full", meta.dot)} />
      )}
      {status === "queued" ? queuedLabel(position) : meta.label}
    </span>
  );
}

/** Mounts only while the card is open, so a running worker's clock never ticks the link itself. */
function WorkerElapsed({
  since,
  until,
}: {
  readonly since: string;
  readonly until: string | undefined;
}) {
  const now = useLiveNow(until === undefined);
  const end = until === undefined ? now : Date.parse(until);

  return (
    <span data-worker-elapsed="" className="ml-auto shrink-0 tabular-nums">
      {formatLiveElapsed(end - Date.parse(since))}
    </span>
  );
}

export function SubagentInlineLink({
  threadId,
  environmentId,
  label,
}: {
  readonly threadId: string;
  readonly environmentId?: string | undefined;
  readonly label?: ReactNode;
}) {
  const lead = use(LeadIdentityContext);
  const navigate = useNavigate();
  const target = useWorkspaceTarget();
  const current = target.kind === "remote" ? target.environmentId : undefined;
  // Each selector returns a stored object, so an event about another thread leaves this link alone.
  const thread = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const delegation = useWorkspaceSelector((s) =>
    findDelegationForThread(threadId, s.threadDelegations, s.agentWork),
  );
  const links = useWorkspaceSelector((s) => s.delegationLinks);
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
  const providerKind =
    delegation?.modelSelection.providerKind ?? thread?.modelSelection.providerKind;
  const model = delegation?.modelSelection.model ?? link?.model ?? thread?.modelSelection.model;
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

  const remote = environmentId === undefined ? source?.remote : undefined;
  const destination = {
    threadId: remote?.threadId ?? threadId,
    environmentId: environmentId ?? remote?.environment.id ?? current,
  };
  const foreign = environmentId !== undefined && environmentId !== current;
  const go = (event: MouseEvent) => {
    event.preventDefault();
    void navigate(threadLocation(destination.threadId));
  };
  const trigger = (
    <a
      href={threadHref(destination)}
      tabIndex={0}
      onClick={go}
      className={cn(LINK_CLASS, "font-medium whitespace-nowrap")}
    >
      {label ?? (foreign ? threadId : key)}
    </a>
  );

  if (foreign) return trigger;

  if (source === undefined && thread === undefined) {
    return (
      <HoverCard trigger={trigger}>
        <p className="text-meta text-fg-muted">
          {loading ? "Loading detailsâ€¦" : "Thread not found. It may have been deleted."}
        </p>
      </HoverCard>
    );
  }

  return (
    <HoverCard side="bottom" className="w-[min(24rem,calc(100vw-1.5rem))]" trigger={trigger}>
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-meta text-fg-muted">
          {lead && parent !== undefined && (
            <BotIdenticon avatar={botAvatarFor(parent)} size="sm" className="size-3.5" />
          )}
          <Icon icon={CircleIcon} className="size-[0.8125rem] shrink-0" />
          <span
            className={lead ? "truncate font-mono text-[0.6875rem] tracking-tight" : "truncate"}
          >
            {key}
          </span>
          <StatusIndicator
            status={status}
            position={delegation?.queue?.position ?? link?.queue?.position}
          />
        </div>
        <p className="line-clamp-2 text-body leading-snug font-semibold text-fg">{title}</p>
        {(model !== undefined || delegation !== undefined) && (
          <div className="flex min-w-0 items-center gap-1.5 text-meta text-fg-muted">
            {model !== undefined && (
              <span className="inline-flex min-w-0 items-center gap-1">
                {providerKind !== undefined && (
                  <BrandLogo brand={providerKind} className="size-[0.75rem] shrink-0" />
                )}
                <span className="truncate">{model}</span>
              </span>
            )}
            {delegation !== undefined && (
              <WorkerElapsed
                since={delegation.createdAt}
                until={isRunningStatus(status) ? undefined : delegation.completedAt}
              />
            )}
          </div>
        )}
        {nestedRows.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-edge pt-2">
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
        )}
      </div>
    </HoverCard>
  );
}
