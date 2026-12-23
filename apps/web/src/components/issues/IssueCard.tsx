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

  const cardBot = assigneeAgent ?? agent;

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
        "group/card flex w-full cursor-pointer flex-col items-stretch gap-2.5 overflow-hidden rounded-[0.75rem] bg-panel p-3.5 text-left outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-raised focus-visible:shadow-focus",
        hasFooter ? "h-[7.625rem]" : "h-[5.625rem]",
        selected && "bg-selected",
      )}
    >
      <div className="flex items-start gap-2.5">
        <p className="min-w-0 flex-1 line-clamp-2 text-[0.875rem] leading-[1.35] font-medium text-fg">
          {issue.title}
        </p>
        {issue.assignee.kind === "user" ? (
          <span
            title="Assigned to you"
            className="grid size-5 shrink-0 place-items-center rounded-full bg-avatar text-[0.625rem] font-semibold text-on-avatar"
          >
            <Icon icon={UserIcon} className="size-[0.8125rem]" />
          </span>
        ) : cardBot !== undefined ? (
          <span title={`Assigned to ${cardBot.name}`} className="shrink-0">
            <BotIdenticon avatar={botAvatarFor(cardBot)} size="sm" className="size-5" />
          </span>
        ) : null}
      </div>

      <div className="mt-auto flex flex-nowrap items-center gap-2 overflow-hidden text-meta text-fg-muted">
        <span className="min-w-0 truncate">{agent?.projectName ?? issue.key}</span>
        {issue.prNumber !== undefined && (
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-fg-faint">
            <Icon icon={GitBranchIcon} className="size-3.5" />#{issue.prNumber}
          </span>
        )}
        {issue.dueDate && (
          <span className="inline-flex shrink-0 items-center gap-1 text-fg-muted">
            <Icon icon={CalendarIcon} className="size-3.5" />
            {formatCalendarDate(issue.dueDate)}
          </span>
        )}
        {issue.labels.slice(0, 1).map((label) => (
          <span
            key={label}
            className="shrink-0 rounded-chip bg-fg/[0.06] px-1.5 py-0.5 text-[0.6875rem] text-fg-secondary"
          >
            {label}
          </span>
        ))}
        <div className="flex-1" />
        {(issue.commentCount ?? 0) > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 text-fg-faint">
            <Icon icon={MessageIcon} className="size-3.5" />
            {issue.commentCount}
          </span>
        )}
        <Icon
          icon={priorityMeta.icon}
          className={cn("size-[0.9375rem] shrink-0", priorityMeta.iconClass)}
        />
      </div>
    </button>
  );
});
