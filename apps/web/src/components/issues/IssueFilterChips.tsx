import { X as XIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssuePriority } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import type { ReactNode } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { ISSUE_SCOPES, type IssueScope } from "./issueFilters.ts";
import { ISSUE_PRIORITY_META } from "./issueMeta.ts";

interface IssueFilterChipsProps {
  readonly scope: IssueScope | null;
  readonly agent: Agent | undefined;
  readonly priority: AgentIssuePriority | null;
  readonly onClearScope: () => void;
  readonly onClearAgent: () => void;
  readonly onClearPriority: () => void;
}

export function IssueFilterChips({
  scope,
  agent,
  priority,
  onClearScope,
  onClearAgent,
  onClearPriority,
}: IssueFilterChipsProps) {
  const priorityMeta = priority === null ? undefined : ISSUE_PRIORITY_META[priority];
  if (scope === null && agent === undefined && priorityMeta === undefined) return null;

  const clearAll = () => {
    onClearScope();
    onClearAgent();
    onClearPriority();
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pb-2">
      {scope !== null && (
        <FilterChip name="scope" onClear={onClearScope}>
          {ISSUE_SCOPES.find((candidate) => candidate.id === scope)?.label}
        </FilterChip>
      )}
      {agent !== undefined && (
        <FilterChip name="agent" onClear={onClearAgent}>
          <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
          <span className="max-w-40 truncate">{agent.name}</span>
        </FilterChip>
      )}
      {priorityMeta !== undefined && (
        <FilterChip name="priority" onClear={onClearPriority}>
          <Icon
            icon={priorityMeta.icon}
            className={cn("size-[0.9375rem]", priorityMeta.iconClass)}
          />
          {priorityMeta.label}
        </FilterChip>
      )}
      <Button variant="ghost" size="sm" onClick={clearAll} className="text-fg-muted">
        Clear
      </Button>
    </div>
  );
}

function FilterChip({
  name,
  onClear,
  children,
}: {
  readonly name: string;
  readonly onClear: () => void;
  readonly children: ReactNode;
}) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-chip bg-fg/6 pl-2 text-label text-fg">
      {children}
      <button
        type="button"
        tabIndex={0}
        aria-label={`Clear ${name} filter`}
        onClick={onClear}
        className="-ml-0.5 grid size-6 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={XIcon} className="size-[0.75rem]" />
      </button>
    </span>
  );
}
