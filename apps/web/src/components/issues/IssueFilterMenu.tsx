import { Menu } from "@base-ui/react/menu";
import { Filter as FilterIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssuePriority } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import type { ReactNode } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuGroup, MenuPopup, MenuRadioItem, MenuSeparator } from "@/components/ui/Menu.tsx";
import { ScrollFadeArea } from "@/components/ui/ScrollFadeArea.tsx";
import { cn } from "@/lib/utils.ts";
import { ISSUE_SCOPES, type IssueFilters, type IssueScope } from "./issueFilters.ts";
import { ISSUE_PRIORITY_META, ISSUE_PRIORITY_ORDER } from "./issueMeta.ts";

const ANY = "any";
const ROW_CLASS = "h-7";

interface IssueFilterMenuProps {
  readonly filters: IssueFilters;
  readonly agents: ReadonlyArray<Agent>;
  readonly onScopeChange: (scope: IssueScope) => void;
  readonly onAgentChange: (agentId: string | null) => void;
  readonly onPriorityChange: (priority: AgentIssuePriority | null) => void;
}

export function IssueFilterMenu({
  filters,
  agents,
  onScopeChange,
  onAgentChange,
  onPriorityChange,
}: IssueFilterMenuProps) {
  const active = filters.scope !== null || filters.agentId !== null || filters.priority !== null;

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label="Filter issues"
        className={buttonClass(
          "ghost",
          "icon",
          cn("desktop-no-drag data-popup-open:bg-(--wash)", active && "bg-fg/6 text-fg"),
        )}
      >
        <Icon icon={FilterIcon} />
      </Menu.Trigger>
      <MenuPopup
        label="Filter issues"
        align="end"
        className="max-h-(--available-height) w-56 scroll-pt-8 scroll-pb-1"
      >
        <FilterSection
          label="Scope"
          value={filters.scope}
          onChange={(value) => {
            const scope = ISSUE_SCOPES.find((candidate) => candidate.id === value);
            if (scope !== undefined) onScopeChange(scope.id);
          }}
        >
          {ISSUE_SCOPES.map((scope) => (
            <MenuRadioItem key={scope.id} value={scope.id} className={ROW_CLASS}>
              {scope.label}
            </MenuRadioItem>
          ))}
        </FilterSection>
        <MenuSeparator />
        <FilterSection
          label="Agent"
          value={filters.agentId ?? ANY}
          onChange={(value) => onAgentChange(value === ANY ? null : value)}
        >
          <ScrollFadeArea maxHeightClassName="max-h-46">
            <MenuRadioItem value={ANY} className={ROW_CLASS}>
              All agents
            </MenuRadioItem>
            {agents.map((agent) => (
              <MenuRadioItem key={agent.id} value={agent.id} className={ROW_CLASS}>
                <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                <span className="truncate">{agent.name}</span>
              </MenuRadioItem>
            ))}
          </ScrollFadeArea>
        </FilterSection>
        <MenuSeparator />
        <FilterSection
          label="Priority"
          value={filters.priority ?? ANY}
          onChange={(value) =>
            onPriorityChange(ISSUE_PRIORITY_ORDER.find((candidate) => candidate === value) ?? null)
          }
        >
          <MenuRadioItem value={ANY} className={ROW_CLASS}>
            Any priority
          </MenuRadioItem>
          {ISSUE_PRIORITY_ORDER.map((priority) => {
            const { icon, iconClass, label } = ISSUE_PRIORITY_META[priority];

            return (
              <MenuRadioItem key={priority} value={priority} className={ROW_CLASS}>
                <Icon icon={icon} className={cn("size-[0.9375rem]", iconClass)} />
                {label}
              </MenuRadioItem>
            );
          })}
        </FilterSection>
      </MenuPopup>
    </Menu.Root>
  );
}

function FilterSection({
  label,
  value,
  onChange,
  children,
}: {
  readonly label: string;
  readonly value: string | null;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
}) {
  return (
    <MenuGroup label={label}>
      <Menu.RadioGroup value={value} onValueChange={onChange}>
        {children}
      </Menu.RadioGroup>
    </MenuGroup>
  );
}
