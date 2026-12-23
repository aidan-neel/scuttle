import {
  CircleDashed as CircleDashedIcon,
  GitBranch as GitBranchIcon,
  GitMerge as GitMergeIcon,
  GitPullRequest as GitPullRequestIcon,
} from "@mynaui/icons-react";
import type { AgentIssue, PrSnapshot } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type MouseEvent, type ReactNode, useContext, useSyncExternalStore } from "react";
import { PrRailContext } from "./prRail.ts";
import { PrDetails } from "./PrDetails.tsx";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { ISSUE_PRIORITY_META, ISSUE_STATE_META } from "@/components/issues/issueMeta.ts";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { scopedKey, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { createLruCache } from "@/lib/lruCache.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { memoByRefs } from "@/lib/refMemo.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector, type WorkspaceState } from "@/lib/workspace.tsx";
import {
  type EntityRef,
  isIssueKey,
  keyResolver,
  type LinkifyOptions,
  linkifyText,
  mayContainEntity,
  type PrRef,
  prNumberLabel,
  projectKeyScope,
} from "./entityLinks.ts";
import { BareKeyProjectContext } from "./entityScope.ts";
import { HoverCard, INLINE_ICON_CLASS, LINK_CLASS, PILL_CLASS } from "./HoverCard.tsx";
import { SubagentInlineLink } from "./SubagentInlineLink.tsx";

export { SubagentInlineLink };

const PR_STALE_MS = 60_000;

type PrEntry =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: PrSnapshot; readonly at: number }
  | { readonly status: "error" };

const prCache = createLruCache<string, PrEntry>(128);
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

const loadPr = (key: string, url: string, target: WorkspaceTarget) => {
  const current = prCache.get(key);
  if (prInflight.has(key)) return;
  if (current?.status === "ready" && Date.now() - current.at < PR_STALE_MS) return;
  prInflight.add(key);
  if (current?.status !== "ready") setPrEntry(key, { status: "loading" });
  void getPlatformApi(target)
    .then((api) => api.readPr({ url }))
    .then(
      (snapshot) => setPrEntry(key, { status: "ready", snapshot, at: Date.now() }),
      () => {
        if (prCache.get(key)?.status !== "ready") setPrEntry(key, { status: "error" });
      },
    )
    .finally(() => prInflight.delete(key));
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
    iconClass: "text-merged",
    pill: "text-merged border-merged/30 bg-merged/10",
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

function CheckSummary({ snapshot }: { readonly snapshot: PrSnapshot }) {
  const { passedChecks, failedChecks, pendingChecks } = snapshot;
  if (passedChecks + failedChecks + pendingChecks === 0) return null;
  return (
    <span
      role="img"
      aria-label={`Checks: ${passedChecks} passed, ${failedChecks} failed, ${pendingChecks} pending`}
      className="inline-flex items-center gap-2 tabular-nums"
    >
      <span className="text-success">✓ {passedChecks}</span>
      <span className={failedChecks > 0 ? "text-danger" : undefined}>✕ {failedChecks}</span>
      <span className={pendingChecks > 0 ? "text-warning" : undefined}>● {pendingChecks}</span>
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
        <span className="ml-auto truncate text-meta text-fg-muted">{pr.repo}</span>
      </div>
      {snapshot !== null ? (
        <>
          <p className="line-clamp-2 text-body leading-snug font-medium text-fg">
            {snapshot.title}
          </p>
          <div className="flex items-center gap-2 text-meta text-fg-muted">
            <span className="inline-flex min-w-0 items-center gap-1 tabular-nums text-[0.6875rem]">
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
            ? "Couldn't load details. Hover again to retry."
            : "Loading details…"}
        </p>
      )}
    </div>
  );
}

function PrInlineLink({ pr, label }: { readonly pr: PrRef; readonly label?: ReactNode }) {
  const inThread = useContext(BareKeyProjectContext) !== null;
  const target = useWorkspaceTarget();
  const key = scopedKey(target, pr.canonicalUrl);
  const entry = usePrEntry(key);
  const snapshot = entry?.status === "ready" ? entry.snapshot : null;
  const meta = snapshot === null ? null : PR_STATE_META[prVisualState(snapshot)];
  const rail = useContext(PrRailContext);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    event.preventDefault();
    if (!inThread || !rail || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return openExternalUrl(pr.url);
    loadPr(key, pr.canonicalUrl, target);
    rail.select(rail.pr?.canonicalUrl === pr.canonicalUrl ? null : pr, event.currentTarget);
  };
  return (
    <HoverCard
      onOpen={() => loadPr(key, pr.canonicalUrl, target)}
      trigger={
        <a href={pr.url} tabIndex={0} onClick={open} className={LINK_CLASS}>
          <Icon
            icon={meta?.icon ?? GitPullRequestIcon}
            className={cn(INLINE_ICON_CLASS, meta?.iconClass ?? "text-fg-muted")}
          />
          {label ?? prNumberLabel(pr)}
        </a>
      }
    >
      <PrCardBody pr={pr} entry={entry} />
    </HoverCard>
  );
}

export function PrRail({ pr, className }: { readonly pr: PrRef; readonly className: string }) {
  const target = useWorkspaceTarget();
  const entry = usePrEntry(scopedKey(target, pr.canonicalUrl));
  const snapshot = entry?.status === "ready" ? entry.snapshot : null;
  const meta = snapshot === null ? null : PR_STATE_META[prVisualState(snapshot)];
  return (
    <PrDetails
      pr={pr}
      snapshot={snapshot}
      failed={entry?.status === "error"}
      className={className}
      state={
        meta && (
          <span className={cn(PILL_CLASS, meta.pill)}>
            <Icon icon={meta.icon} className="mr-1 size-3" />
            {meta.label}
          </span>
        )
      }
      renderIssue={(issue) => <IssueInlineLink issueKey={issue.key} issueId={issue.id} />}
    />
  );
}

const issueIcon = (issue: AgentIssue | undefined): { icon: UiIcon; className: string } => {
  if (issue === undefined || issue.state === "backlog" || issue.state === "todo") {
    return { icon: CircleDashedIcon, className: "text-fg-muted" };
  }
  const meta = ISSUE_STATE_META[issue.state];
  return { icon: meta.icon, className: meta.iconClass };
};

interface IssueIndex {
  readonly byId: ReadonlyMap<string, AgentIssue>;
  readonly byKey: ReadonlyMap<string, AgentIssue>;
}

const issueIndex = memoByRefs((issues: ReadonlyArray<AgentIssue>): IssueIndex => {
  const byId = new Map<string, AgentIssue>();
  const byKey = new Map<string, AgentIssue>();
  for (const issue of issues) {
    byId.set(issue.id, issue);
    if (!byKey.has(issue.key)) byKey.set(issue.key, issue);
  }

  return { byId, byKey };
});

function IssueInlineLink({
  issueKey: refKey,
  issueId,
  label,
}: {
  readonly issueKey: string | null;
  readonly issueId?: string | undefined;
  readonly label?: ReactNode;
}) {
  const navigate = useNavigate();
  const issue = useWorkspaceSelector((s) => {
    const index = issueIndex(s.issues);
    if (issueId !== undefined) return index.byId.get(issueId);
    return refKey === null ? undefined : index.byKey.get(refKey);
  });
  const loading = useWorkspaceSelector((s) => s.loading);
  const issueKey = issue?.key ?? refKey ?? "Issue";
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
    <a
      href={`/issues?issue=${encodeURIComponent(issueKey)}`}
      tabIndex={0}
      onClick={go}
      className={LINK_CLASS}
    >
      <Icon icon={icon} className={cn(INLINE_ICON_CLASS, className)} />
      {label ?? issueKey}
    </a>
  );
  if (issue === undefined) {
    if (loading) return trigger;
    return (
      <HoverCard trigger={trigger}>
        <p className="text-meta text-fg-muted">Issue not found. It may have been deleted.</p>
      </HoverCard>
    );
  }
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
      return (
        <SubagentInlineLink
          threadId={entity.threadId}
          environmentId={entity.environmentId}
          label={label}
        />
      );
    case "issue":
      return <IssueInlineLink issueKey={entity.key} label={label} issueId={entity.issueId} />;
  }
}

interface InProject {
  readonly id: string;
  readonly projectId: string;
}

// Which ids sit in each project, cached per list, so a thread that only changed its status or
// update time leaves the resolver, and every linkified line that uses it, as they were.
const membersByList = new WeakMap<ReadonlyArray<InProject>, Map<string, string>>();

const projectMembers = (items: ReadonlyArray<InProject>, projectId: string): string => {
  let byProject = membersByList.get(items);
  if (byProject === undefined) {
    byProject = new Map();
    membersByList.set(items, byProject);
  }
  const known = byProject.get(projectId);
  if (known !== undefined) return known;
  const members = items
    .filter((item) => item.projectId === projectId)
    .map((item) => item.id)
    .toSorted()
    .join(" ");
  byProject.set(projectId, members);

  return members;
};

interface SharedResolver {
  readonly issues: WorkspaceState["issues"];
  readonly workers: WorkspaceState["delegationLinks"];
  readonly projectId: string | null;
  readonly agentMembers: string;
  readonly threadMembers: string;
  readonly resolve: ReturnType<typeof keyResolver>;
}

const MAX_SHARED_RESOLVERS = 64;

// One slot per project: lines scoped to different projects mount side by side, and a single shared
// slot made each one's snapshot check evict the other's, so useSyncExternalStore never settled.
const sharedResolvers = new Map<string | null, SharedResolver>();

const rememberResolver = (shared: SharedResolver) => {
  sharedResolvers.delete(shared.projectId);
  sharedResolvers.set(shared.projectId, shared);
  if (sharedResolvers.size <= MAX_SHARED_RESOLVERS) return;
  const oldest = sharedResolvers.keys().next();
  if (oldest.done !== true) sharedResolvers.delete(oldest.value);
};

/** One bare-key resolver per project, rebuilt only when what it resolves changes. */
const selectKeyResolver = (s: WorkspaceState, projectId: string | null) => {
  const agentMembers = projectId === null ? "" : projectMembers(s.agents, projectId);
  const threadMembers = projectId === null ? "" : projectMembers(s.threads, projectId);
  const shared = sharedResolvers.get(projectId);
  if (
    shared !== undefined &&
    shared.issues === s.issues &&
    shared.workers === s.delegationLinks &&
    shared.agentMembers === agentMembers &&
    shared.threadMembers === threadMembers
  ) {
    return shared.resolve;
  }
  const scope = projectKeyScope(projectId, { agents: s.agents, threads: s.threads });
  const resolve = keyResolver(s.issues, s.delegationLinks, scope);
  rememberResolver({
    issues: s.issues,
    workers: s.delegationLinks,
    projectId,
    agentMembers,
    threadMembers,
    resolve,
  });

  return resolve;
};

function LinkifiedText({
  text,
  options,
}: {
  readonly text: string;
  readonly options?: LinkifyOptions | undefined;
}) {
  const projectId = useContext(BareKeyProjectContext);
  const resolveKey = useWorkspaceSelector((s) => selectKeyResolver(s, projectId));
  const segments = linkifyText(text, resolveKey, options);
  return segments.map((segment, idx) =>
    segment.kind === "text" ? (
      segment.text
    ) : (
      <EntityLink
        key={idx}
        entity={segment.ref}
        label={isIssueKey(segment.text) ? segment.text : undefined}
      />
    ),
  );
}

export const renderEntityText = (text: string, key: string, options?: LinkifyOptions): ReactNode =>
  mayContainEntity(text) ? <LinkifiedText key={key} text={text} options={options} /> : text;
