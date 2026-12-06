import {
  Calendar as CalendarIcon,
  Message as MessageIcon,
  GitBranch as GitBranchIcon,
  User as UserIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import { memo } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { formatCalendarDate } from "@/lib/calendarDate.ts";
import { cn } from "@/lib/utils.ts";
import { ISSUE_PRIORITY_META } from "./issueMeta.ts";

export const ISSUE_CARD_BASE_REM = 5.625;
export const ISSUE_CARD_FOOTER_REM = 7.625;

export function hasIssueCardFooter(issue: AgentIssue): boolean {
  return (
    issue.labels.length > 0 ||
    issue.prNumber !== undefined ||
    issue.dueDate !== undefined ||
    (issue.commentCount ?? 0) > 0
  );
}

interface IssueCardProps {
  readonly issue: AgentIssue;
  readonly agent: Agent | undefined;
  readonly assigneeAgent: Agent | undefined;
  readonly selected: boolean;
  readonly onSelect: (issue: AgentIssue) => void;
  readonly onDragStart: (issue: AgentIssue) => void;
}

export const IssueCard = memo(function IssueCard({
  issue,
  agent,
  assigneeAgent,
  selected,
  onSelect,
  onDragStart,
}: IssueCardProps) {
  const priorityMeta = ISSUE_PRIORITY_META[issue.priority];
  const hasFooter = hasIssueCardFooter(issue);

  return (
    <button
      type="button"
      tabIndex={0}
      data-issue-card={issue.id}
      aria-current={selected ? "true" : undefined}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", issue.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart(issue);
      }}
      onClick={() => onSelect(issue)}
      className={cn(
        "group/card flex w-full cursor-pointer flex-col items-stretch gap-2 overflow-hidden rounded-card bg-panel p-3 text-left shadow-raised outline-none transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-raised focus-visible:shadow-focus",
        hasFooter ? "h-[7.625rem]" : "h-[5.625rem]",
        selected && "bg-raised ring-1 ring-primary/60",
      )}
    >
      <div className="flex items-center gap-1.5">
        <Icon
          icon={priorityMeta.icon}
          className={cn("size-[0.9375rem] shrink-0", priorityMeta.iconClass)}
        />
        <span className="shrink-0 font-mono text-meta font-medium whitespace-nowrap text-fg-muted">
          {issue.key}
        </span>
        {agent && <span className="min-w-0 truncate text-meta text-fg-faint">· {agent.name}</span>}
        <div className="flex-1" />
        {issue.assignee.kind === "user" && (
          <span
            title="Assigned to you"
            className="grid size-5 shrink-0 place-items-center rounded-full bg-avatar text-[0.625rem] font-semibold text-on-avatar"
          >
            <Icon icon={UserIcon} className="size-[0.8125rem]" />
          </span>
        )}
        {issue.assignee.kind === "agent" && assigneeAgent && (
          <span title={`Assigned to ${assigneeAgent.name}`} className="shrink-0">
            <BotIdenticon avatar={botAvatarFor(assigneeAgent)} size="sm" className="size-4.5" />
          </span>
        )}
      </div>

      <p className="line-clamp-2 text-body leading-[1.35] font-medium text-fg">{issue.title}</p>

      {hasFooter && (
        <div className="mt-auto flex flex-nowrap items-center gap-1.5 overflow-hidden pt-0.5">
          {issue.labels.slice(0, 3).map((label) => (
            <span
              key={label}
              className="shrink-0 rounded-chip bg-fg/[0.06] px-1.5 py-0.5 text-[0.6875rem] font-medium text-fg-secondary"
            >
              {label}
            </span>
          ))}
          {issue.prNumber !== undefined && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-chip bg-success/12 px-1.5 py-0.5 font-mono text-[0.6875rem] text-success">
              <Icon icon={GitBranchIcon} className="size-[0.8125rem]" />#{issue.prNumber}
            </span>
          )}
          {issue.dueDate && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[0.6875rem] text-fg-muted">
              <Icon icon={CalendarIcon} className="size-[0.8125rem]" />
              {formatCalendarDate(issue.dueDate)}
            </span>
          )}
          {(issue.commentCount ?? 0) > 0 && (
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[0.6875rem] text-fg-muted">
              <Icon icon={MessageIcon} className="size-[0.8125rem]" />
              {issue.commentCount}
            </span>
          )}
        </div>
      )}
    </button>
  );
});
