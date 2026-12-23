import { Menu } from "@base-ui/react/menu";
import { User as UserIcon } from "@mynaui/icons-react";
import type {
  Agent,
  AgentIssueAssignee,
  AgentIssuePriority,
  AgentIssueState,
} from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MenuPopup, MenuRadioItem, MenuSeparator } from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils.ts";
import {
  ISSUE_PRIORITY_META,
  ISSUE_PRIORITY_ORDER,
  ISSUE_STATE_META,
  ISSUE_STATE_ORDER,
} from "./issueMeta.ts";
import { PROPERTY_PILL_CLASS } from "./issuePickerStyles.ts";

const ICON_CLASS = "size-[0.9375rem]";

interface PropertyMeta {
  readonly label: string;
  readonly icon: UiIcon;
  readonly iconClass: string;
}

interface PropertyPickerProps<Value extends string> {
  readonly name: string;
  readonly value: Value;
  readonly order: ReadonlyArray<Value>;
  readonly meta: Readonly<Record<Value, PropertyMeta>>;
  readonly onChange: (value: Value) => void;
  readonly className: string;
}

function PropertyPicker<Value extends string>({
  name,
  value,
  order,
  meta,
  onChange,
  className,
}: PropertyPickerProps<Value>) {
  const current = meta[value];

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`${name}, ${current.label}`}
        className={cn(PROPERTY_PILL_CLASS, className)}
      >
        <Icon icon={current.icon} className={cn(ICON_CLASS, current.iconClass)} />
        <span>{current.label}</span>
      </Menu.Trigger>
      <MenuPopup label={name} className="min-w-44">
        <Menu.RadioGroup value={value} onValueChange={(next: Value) => onChange(next)}>
          {order.map((option) => (
            <MenuRadioItem key={option} value={option}>
              <Icon icon={meta[option].icon} className={cn(ICON_CLASS, meta[option].iconClass)} />
              {meta[option].label}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

export function IssueStatePicker({
  value,
  onChange,
}: {
  readonly value: AgentIssueState;
  readonly onChange: (state: AgentIssueState) => void;
}) {
  return (
    <PropertyPicker
      name="Status"
      value={value}
      order={ISSUE_STATE_ORDER}
      meta={ISSUE_STATE_META}
      onChange={onChange}
      className="text-fg"
    />
  );
}

export function IssuePriorityPicker({
  value,
  onChange,
}: {
  readonly value: AgentIssuePriority;
  readonly onChange: (priority: AgentIssuePriority) => void;
}) {
  return (
    <PropertyPicker
      name="Priority"
      value={value}
      order={ISSUE_PRIORITY_ORDER}
      meta={ISSUE_PRIORITY_META}
      onChange={onChange}
      className={value === "none" ? "text-fg-muted" : "text-fg"}
    />
  );
}

export function IssueAssigneePicker({
  assignee,
  agents,
  onChange,
}: {
  readonly assignee: AgentIssueAssignee;
  readonly agents: ReadonlyArray<Agent>;
  readonly onChange: (assignee: AgentIssueAssignee) => void;
}) {
  const current = assignee.kind === "agent" ? assignee.agentId : assignee.kind;
  const assignedAgent = agents.find((agent) => agent.id === current);

  const assign = (value: string) => {
    if (value === "unassigned" || value === "user") {
      onChange({ kind: value });
      return;
    }

    const agent = agents.find((candidate) => candidate.id === value);
    if (agent !== undefined) onChange({ kind: "agent", agentId: agent.id });
  };

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Assignee, ${assignedAgent?.name ?? (assignee.kind === "user" ? "Me" : "none")}`}
        className={cn(
          PROPERTY_PILL_CLASS,
          assignee.kind === "unassigned" ? "text-fg-muted" : "text-fg",
        )}
      >
        {assignedAgent === undefined ? (
          <>
            <Icon icon={UserIcon} className={cn(ICON_CLASS, "text-fg-muted")} />
            <span>{assignee.kind === "user" ? "Me" : "Assignee"}</span>
          </>
        ) : (
          <>
            <BotIdenticon avatar={botAvatarFor(assignedAgent)} size="sm" />
            <span className="max-w-28 truncate">{assignedAgent.name}</span>
          </>
        )}
      </Menu.Trigger>
      <MenuPopup label="Assignee" className="max-w-64 min-w-48">
        <Menu.RadioGroup value={current} onValueChange={assign}>
          <MenuRadioItem value="unassigned">
            <Icon icon={UserIcon} className={cn(ICON_CLASS, "text-fg-faint")} />
            Unassigned
          </MenuRadioItem>
          <MenuRadioItem value="user">
            <Icon icon={UserIcon} className={cn(ICON_CLASS, "text-fg-secondary")} />
            Me
          </MenuRadioItem>
          {agents.length > 0 && <MenuSeparator />}
          {agents.map((agent) => (
            <MenuRadioItem key={agent.id} value={agent.id}>
              <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
              <span className="min-w-0 truncate">{agent.name}</span>
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}
