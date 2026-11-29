import { PreviewCard } from "@base-ui/react/preview-card";
import {
  Chat as ChatIcon,
  CircleDashed as CircleDashedIcon,
  DangerCircle as DangerCircleIcon,
  GitBranch as GitBranchIcon,
  GitMerge as GitMergeIcon,
  GitPullRequest as GitPullRequestIcon,
  XCircle as XCircleIcon,
} from "@mynaui/icons-react";
import type { AgentDelegation, AgentIssue, DelegationLink, PrSnapshot } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type MouseEvent, type ReactElement, type ReactNode, useSyncExternalStore } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { ISSUE_PRIORITY_META, ISSUE_STATE_META } from "@/components/issues/issueMeta.ts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type EntityRef,
  linkifyText,
  mayContainEntity,
  type PrRef,
  prNumberLabel,
} from "./entityLinks.ts";

const OPEN_DELAY_MS = 350;
const CLOSE_DELAY_MS = 120;
const PR_STALE_MS = 60_000;

const LINK_CLASS =
  "cursor-pointer rounded-[0.1875rem] text-input no-underline decoration-input/50 underline-offset-2 outline-none transition-colors hover:underline focus-visible:shadow-focus";
const INLINE_ICON_CLASS = "mr-[0.2em] inline-block size-[0.875em] align-[-0.125em]";
const POPUP_CLASS =
  "w-[min(20rem,calc(100vw-1.5rem))] origin-(--transform-origin) rounded-card border border-edge bg-menu p-3 text-left text-label font-normal text-fg shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";
const PILL_CLASS =
  "inline-flex h-[1.125rem] shrink-0 items-center rounded-chip border px-1.5 text-[0.6875rem] leading-none font-medium";

type PrEntry =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: PrSnapshot; readonly at: number }
  | { readonly status: "error" };

const prCache = new Map<string, PrEntry>();
const prInflight = new Set<string>();
const prListeners = new Set<() => void>();

const subscribePr = (listener: () => void) => {
  prListeners.add(listener);
  return () => {
    prListeners.delete(listener);
  };
};

const setPrEntry = (url: string, entry: PrEntry) => {
  prCache.set(url, entry);
  for (const listener of prListeners) listener();
};

const loadPr = (url: string) => {
  const current = prCache.get(url);
  if (prInflight.has(url)) return;
  if (current?.status === "ready" && Date.now() - current.at < PR_STALE_MS) return;
  prInflight.add(url);
  if (current?.status !== "ready") setPrEntry(url, { status: "loading" });
  void getPlatformApi()
    .then((api) => api.readPr({ url }))
    .then(
      (snapshot) => setPrEntry(url, { status: "ready", snapshot, at: Date.now() }),
      () => {
        if (prCache.get(url)?.status !== "ready") setPrEntry(url, { status: "error" });
      },
    )
    .finally(() => prInflight.delete(url));
};

const usePrEntry = (url: string) =>
  useSyncExternalStore(
    subscribePr,
    () => prCache.get(url),
    () => prCache.get(url),
  );

type PrVisualState = "open" | "merged" | "closed" | "draft";

const prVisualState = (snapshot: PrSnapshot): PrVisualState =>
  snapshot.state === "open" && snapshot.isDraft ? "draft" : snapshot.state;

const PR_STATE_META: Record<
  PrVisualState,
  {
    readonly label: string;
    readonly icon: UiIcon;
    readonly iconClass: string;
    readonly pill: string;
  }
> = {
  open: {
    label: "Open",
    icon: GitPullRequestIcon,
    iconClass: "text-success",
    pill: "text-success border-success/25 bg-success/10",
  },
  merged: {
    label: "Merged",
    icon: GitMergeIcon,
    iconClass: "text-violet-400",
    pill: "text-violet-300 border-violet-400/30 bg-violet-400/10",
  },
  closed: {
    label: "Closed",
    icon: GitPullRequestIcon,
    iconClass: "text-danger",
    pill: "text-danger border-danger/25 bg-danger/10",
  },
  draft: {
    label: "Draft",
    icon: GitPullRequestIcon,
    iconClass: "text-fg-muted",
    pill: "text-fg-muted border-edge bg-panel",
  },
};

function HoverCard({
  trigger,
  onOpen,
  children,
}: {
  readonly trigger: ReactElement;
  readonly onOpen?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <PreviewCard.Root
      onOpenChange={(open) => {
        if (open) onOpen?.();
      }}
    >
      <PreviewCard.Trigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        onMouseEnter={onOpen}
        render={trigger}
      />
      <PreviewCard.Portal>
        <PreviewCard.Positioner side="top" align="start" sideOffset={6} className="z-50">
          <PreviewCard.Popup className={POPUP_CLASS}>{children}</PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

function CheckSummary({ snapshot }: { readonly snapshot: PrSnapshot }) {
  const { passedChecks, failedChecks, pendingChecks } = snapshot;
  if (passedChecks + failedChecks + pendingChecks === 0) return null;
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className="text-success">✓ {passedChecks}</span>
      <span className={failedChecks > 0 ? "text-danger" : "text-fg-faint"}>✕ {failedChecks}</span>
      <span className={pendingChecks > 0 ? "text-warning" : "text-fg-faint"}>
        ● {pendingChecks}
      </span>
    </span>
  );
}

function PrCardBody({ pr, entry }: { readonly pr: PrRef; readonly entry: PrEntry | undefined }) {
  const snapshot = entry?.status === "ready" ? entry.snapshot : null;
  const meta = snapshot === null ? null : PR_STATE_META[prVisualState(snapshot)];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Icon
          icon={meta?.icon ?? GitPullRequestIcon}
          className={cn("size-[0.9375rem] shrink-0", meta?.iconClass ?? "text-fg-muted")}
        />
        <span className="font-medium tabular-nums text-fg-secondary">{prNumberLabel(pr)}</span>
        {meta !== null && <span className={cn(PILL_CLASS, meta.pill)}>{meta.label}</span>}
        <span className="ml-auto truncate text-meta text-fg-faint">{pr.repo}</span>
      </div>
      {snapshot !== null ? (
        <>
          <p className="line-clamp-2 text-body leading-snug font-medium text-fg">
            {snapshot.title}
          </p>
          <div className="flex items-center gap-2 text-meta text-fg-muted">
            <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[0.6875rem]">
              <Icon icon={GitBranchIcon} className="size-[0.8125rem] shrink-0" />
              <span className="truncate">{snapshot.headBranch}</span>
              <span className="shrink-0 text-fg-faint">→</span>
              <span className="truncate">{snapshot.baseBranch}</span>
            </span>
            <span className="ml-auto shrink-0">
              <CheckSummary snapshot={snapshot} />
            </span>
          </div>
        </>
      ) : (
        <p className="text-meta text-fg-muted">
          {entry?.status === "error"
            ? `${pr.repo} ${prNumberLabel(pr)} · details unavailable`
            : "Loading details…"}
        </p>
      )}
    </div>
  );
}

export function PrInlineLink({ pr, label }: { readonly pr: PrRef; readonly label?: ReactNode }) {
  const entry = usePrEntry(pr.canonicalUrl);
  const snapshot = entry?.status === "ready" ? entry.snapshot : null;
  const meta = snapshot === null ? null : PR_STATE_META[prVisualState(snapshot)];
  const open = (event: MouseEvent) => {
    event.preventDefault();
    openExternalUrl(pr.url);
  };
  return (
    <HoverCard
      onOpen={() => loadPr(pr.canonicalUrl)}
      trigger={
        <a href={pr.url} onClick={open} className={LINK_CLASS}>
          <Icon
            icon={meta?.icon ?? GitPullRequestIcon}
            className={cn(INLINE_ICON_CLASS, meta?.iconClass ?? "text-violet-400")}
          />
          {label ?? prNumberLabel(pr)}
        </a>
      }
    >
      <PrCardBody pr={pr} entry={entry} />
    </HoverCard>
  );
}

type SubagentStatus = AgentDelegation["status"] | "thread-running" | "thread-error" | "idle";

const findDelegation = (
  threadId: string,
  byThread: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>,
  work: Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>,
): AgentDelegation | undefined => {
  for (const list of Object.values(byThread)) {
    const hit = list.find((d) => d.childThreadId === threadId);
    if (hit !== undefined) return hit;
  }
  for (const entry of Object.values(work)) {
    const hit = entry.delegations.find((d) => d.childThreadId === threadId);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

function SubagentStatusIcon({
  status,
  className,
}: {
  readonly status: SubagentStatus;
  readonly className: string;
}) {
  if (status === "running" || status === "waiting_parent" || status === "thread-running") {
    return <DotSpinner variant="working" label="Running" className={cn(className, "text-input")} />;
  }
  if (status === "completed")
    return <Icon icon={GitMergeIcon} className={cn(className, "text-success")} />;
  if (status === "failed" || status === "thread-error") {
    return <Icon icon={DangerCircleIcon} className={cn(className, "text-danger")} />;
  }
  if (status === "canceled")
    return <Icon icon={XCircleIcon} className={cn(className, "text-fg-faint")} />;
  return <Icon icon={ChatIcon} className={cn(className, "text-fg-muted")} />;
}

const STATUS_LABEL: Record<SubagentStatus, string> = {
  running: "Running",
  waiting_parent: "Waiting",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
  "thread-running": "Running",
  "thread-error": "Error",
  idle: "Idle",
};

export function SubagentInlineLink({
  threadId,
  label,
}: {
  readonly threadId: string;
  readonly label?: ReactNode;
}) {
  const navigate = useNavigate();
  const thread = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const delegation = useWorkspaceSelector((s) =>
    findDelegation(threadId, s.threadDelegations, s.agentWork),
  );
  const link: DelegationLink | undefined = useWorkspaceSelector((s) =>
    s.delegationLinks.find((l) => l.childThreadId === threadId),
  );
  const status: SubagentStatus =
    delegation?.status ??
    link?.status ??
    (thread?.status.kind === "running"
      ? "thread-running"
      : thread?.status.kind === "error"
        ? "thread-error"
        : "idle");
  const title = delegation?.title ?? link?.title ?? thread?.title ?? "Thread";
  const providerKind =
    delegation?.modelSelection.providerKind ?? thread?.modelSelection.providerKind;
  const model = delegation?.modelSelection.model ?? link?.model ?? thread?.modelSelection.model;
  const role = delegation?.role ?? link?.role;
  const preview = (
    delegation?.resultSummary ??
    delegation?.brief ??
    thread?.activeSummary ??
    ""
  ).trim();
  const href = `/threads/${threadId}`;
  const go = (event: MouseEvent) => {
    event.preventDefault();
    void navigate({ to: "/threads/$threadId", params: { threadId } });
  };

  return (
    <HoverCard
      trigger={
        <a href={href} onClick={go} className={LINK_CLASS}>
          <SubagentStatusIcon status={status} className={INLINE_ICON_CLASS} />
          {label ?? title}
        </a>
      }
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <SubagentStatusIcon status={status} className="size-[0.875rem] shrink-0" />
          <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">{title}</span>
          <span className="shrink-0 text-meta text-fg-faint">{STATUS_LABEL[status]}</span>
        </div>
        {(model !== undefined || role !== undefined || thread?.branch) && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-meta text-fg-muted">
            {model !== undefined && (
              <span className="inline-flex max-w-40 items-center gap-1 rounded-chip bg-fg/6 px-1.5 py-0.5 text-fg-secondary">
                {providerKind !== undefined && (
                  <BrandLogo brand={providerKind} className="size-[0.6875rem]" />
                )}
                <span className="truncate">{model}</span>
              </span>
            )}
            {role !== undefined && (
              <span className="rounded-chip bg-fg/5 px-1.5 py-0.5">{role}</span>
            )}
            {thread?.branch && (
              <span className="inline-flex min-w-0 items-center gap-0.5 font-mono text-[0.6875rem]">
                <Icon icon={GitBranchIcon} className="size-[0.8125rem] shrink-0" />
                <span className="truncate">{thread.branch}</span>
              </span>
            )}
          </div>
        )}
        {preview.length > 0 && (
          <p className="line-clamp-2 text-meta leading-normal text-fg-muted">{preview}</p>
        )}
      </div>
    </HoverCard>
  );
}

const issueIcon = (issue: AgentIssue | undefined): { icon: UiIcon; className: string } => {
  if (issue === undefined || issue.state === "backlog" || issue.state === "todo") {
    return { icon: CircleDashedIcon, className: "text-fg-muted" };
  }
  const meta = ISSUE_STATE_META[issue.state];
  return { icon: meta.icon, className: meta.iconClass };
};

export function IssueInlineLink({
  issueKey,
  label,
}: {
  readonly issueKey: string;
  readonly label?: ReactNode;
}) {
  const navigate = useNavigate();
  const issue = useWorkspaceSelector((s) => s.issues.find((i) => i.key === issueKey));
  const agentId = issue?.assignee.kind === "agent" ? issue.assignee.agentId : null;
  const agentName = useWorkspaceSelector((s) =>
    agentId === null ? undefined : s.agents.find((a) => a.id === agentId)?.name,
  );
  const { icon, className } = issueIcon(issue);
  const go = (event: MouseEvent) => {
    event.preventDefault();
    void navigate({ to: "/issues", search: { issue: issueKey } });
  };
  const trigger = (
    <a href={`/issues?issue=${encodeURIComponent(issueKey)}`} onClick={go} className={LINK_CLASS}>
      <Icon icon={icon} className={cn(INLINE_ICON_CLASS, className)} />
      {label ?? issueKey}
    </a>
  );
  if (issue === undefined) return trigger;
  const state = ISSUE_STATE_META[issue.state];
  const priority = ISSUE_PRIORITY_META[issue.priority];
  const assignee =
    issue.assignee.kind === "user"
      ? "You"
      : issue.assignee.kind === "agent"
        ? (agentName ?? "Agent")
        : "Unassigned";

  return (
    <HoverCard trigger={trigger}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <Icon icon={icon} className={cn("size-[0.9375rem] shrink-0", className)} />
          <span className="font-mono text-meta text-fg-secondary">{issue.key}</span>
          <span className={cn(PILL_CLASS, state.pillClass)}>{state.label}</span>
        </div>
        <p className="line-clamp-2 text-body leading-snug font-medium text-fg">{issue.title}</p>
        <div className="flex items-center gap-2 text-meta text-fg-muted">
          <span className="inline-flex items-center gap-1">
            <Icon icon={priority.icon} className={cn("size-[0.8125rem]", priority.iconClass)} />
            {priority.label}
          </span>
          <span className="text-fg-faint">·</span>
          <span className="truncate">{assignee}</span>
        </div>
      </div>
    </HoverCard>
  );
}

export function EntityLink({
  entity,
  label,
}: {
  readonly entity: EntityRef;
  readonly label?: ReactNode;
}) {
  switch (entity.kind) {
    case "pr":
      return <PrInlineLink pr={entity} label={label} />;
    case "thread":
      return <SubagentInlineLink threadId={entity.threadId} label={label} />;
    case "issue":
      return <IssueInlineLink issueKey={entity.key} label={label} />;
  }
}

function LinkifiedText({ text }: { readonly text: string }) {
  const issues = useWorkspaceSelector((s) => s.issues);
  const segments = linkifyText(text, (key) => issues.some((issue) => issue.key === key));
  return segments.map((segment, idx) =>
    segment.kind === "text" ? segment.text : <EntityLink key={idx} entity={segment.ref} />,
  );
}

export const renderEntityText = (text: string, key: string): ReactNode =>
  mayContainEntity(text) ? <LinkifiedText key={key} text={text} /> : text;
