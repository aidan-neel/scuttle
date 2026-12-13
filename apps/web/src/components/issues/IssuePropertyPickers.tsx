import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import {
  Check as CheckIcon,
  Plus as PlusIcon,
  Tag as TagIcon,
  User as UserIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type {
  Agent,
  AgentIssueAssignee,
  AgentIssuePriority,
  AgentIssueState,
} from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils.ts";
import {
  ISSUE_PRIORITY_META,
  ISSUE_PRIORITY_ORDER,
  ISSUE_STATE_META,
  ISSUE_STATE_ORDER,
} from "./issueMeta.ts";

export const COMPOSER_PILL_CLASS =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-edge bg-panel/65 px-2.5 text-label font-medium text-fg-secondary outline-none transition-[background-color,border-color,color,transform] duration-(--dur-hover) ease-hover hover:border-edge-strong hover:bg-raised hover:text-fg active:scale-[0.98] focus-visible:shadow-focus";

export const POPOVER_CLASS =
  "origin-(--transform-origin) rounded-card bg-menu p-2.5 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:-translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

export function IssueStatePicker({
  value,
  onChange,
  className = COMPOSER_PILL_CLASS,
}: {
  readonly value: AgentIssueState;
  readonly onChange: (state: AgentIssueState) => void;
  readonly className?: string;
}) {
  const meta = ISSUE_STATE_META[value];
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger aria-label={`Status, ${meta.label}`} className={cn(className, "text-fg")}>
        <Icon icon={meta.icon} className={cn("size-[0.9375rem]", meta.iconClass)} />
        <span>{meta.label}</span>
      </Menu.Trigger>
      <MenuPopup label="Status" align="start" className="min-w-44">
        {ISSUE_STATE_ORDER.map((state) => {
          const item = ISSUE_STATE_META[state];
          const active = state === value;
          return (
            <Menu.Item
              key={state}
              onClick={() => onChange(state)}
              className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
            >
              <Icon icon={item.icon} className={cn("size-[0.9375rem]", item.iconClass)} />
              <span className="flex-1">{item.label}</span>
              {active && <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />}
            </Menu.Item>
          );
        })}
      </MenuPopup>
    </Menu.Root>
  );
}

export function IssuePriorityPicker({
  value,
  onChange,
  className = COMPOSER_PILL_CLASS,
}: {
  readonly value: AgentIssuePriority;
  readonly onChange: (priority: AgentIssuePriority) => void;
  readonly className?: string;
}) {
  const meta = ISSUE_PRIORITY_META[value];
  const isMuted = value === "none";
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Priority, ${meta.label}`}
        className={cn(className, isMuted ? "text-fg-muted" : "text-fg")}
      >
        <Icon icon={meta.icon} className={cn("size-[0.9375rem]", meta.iconClass)} />
        <span>{meta.label}</span>
      </Menu.Trigger>
      <MenuPopup label="Priority" align="start" className="min-w-40">
        {ISSUE_PRIORITY_ORDER.map((priority) => {
          const item = ISSUE_PRIORITY_META[priority];
          const active = priority === value;
          return (
            <Menu.Item
              key={priority}
              onClick={() => onChange(priority)}
              className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
            >
              <Icon icon={item.icon} className={cn("size-[0.9375rem]", item.iconClass)} />
              <span className="flex-1">{item.label}</span>
              {active && <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />}
            </Menu.Item>
          );
        })}
      </MenuPopup>
    </Menu.Root>
  );
}

export function IssueAssigneePicker({
  assignee,
  agents,
  onChange,
  className = COMPOSER_PILL_CLASS,
}: {
  readonly assignee: AgentIssueAssignee;
  readonly agents: ReadonlyArray<Agent>;
  readonly onChange: (assignee: AgentIssueAssignee) => void;
  readonly className?: string;
}) {
  const assignedAgent =
    assignee.kind === "agent" ? agents.find((a) => a.id === assignee.agentId) : undefined;
  const assigned = assignee.kind !== "unassigned";

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Assignee, ${assignedAgent?.name ?? (assignee.kind === "user" ? "Me" : "none")}`}
        className={cn(className, assigned ? "text-fg" : "text-fg-muted")}
      >
        {assignedAgent ? (
          <>
            <BotIdenticon avatar={botAvatarFor(assignedAgent)} size="sm" />
            <span className="max-w-28 truncate">{assignedAgent.name}</span>
          </>
        ) : (
          <>
            <Icon icon={UserIcon} className="size-[0.9375rem] text-fg-muted" />
            <span>{assignee.kind === "user" ? "Me" : "Assignee"}</span>
          </>
        )}
      </Menu.Trigger>
      <MenuPopup label="Assignee" align="start" className="min-w-48">
        <Menu.Item
          onClick={() => onChange({ kind: "unassigned" })}
          className={cn(MENU_ITEM_CLASS, assignee.kind === "unassigned" && "bg-selected text-fg")}
        >
          <Icon icon={UserIcon} className="size-[0.9375rem] text-fg-faint" />
          <span className="flex-1">Unassigned</span>
          {assignee.kind === "unassigned" && (
            <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />
          )}
        </Menu.Item>
        <Menu.Item
          onClick={() => onChange({ kind: "user" })}
          className={cn(MENU_ITEM_CLASS, assignee.kind === "user" && "bg-selected text-fg")}
        >
          <Icon icon={UserIcon} className="size-[0.9375rem] text-fg-secondary" />
          <span className="flex-1">Me</span>
          {assignee.kind === "user" && (
            <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />
          )}
        </Menu.Item>
        {agents.length > 0 && <MenuSeparator />}
        {agents.map((agent) => {
          const active = assignee.kind === "agent" && assignee.agentId === agent.id;
          return (
            <Menu.Item
              key={agent.id}
              onClick={() => onChange({ kind: "agent", agentId: agent.id })}
              className={cn(MENU_ITEM_CLASS, active && "bg-selected text-fg")}
            >
              <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
              <span className="min-w-0 flex-1 truncate">{agent.name}</span>
              {active && <Icon icon={CheckIcon} className="size-[0.9375rem] text-fg-muted" />}
            </Menu.Item>
          );
        })}
      </MenuPopup>
    </Menu.Root>
  );
}

export function IssueLabelsPicker({
  labels,
  onChange,
  className = COMPOSER_PILL_CLASS,
  trigger,
}: {
  readonly labels: ReadonlyArray<string>;
  readonly onChange: (labels: ReadonlyArray<string>) => void;
  readonly className?: string;
  readonly trigger?: { readonly label: string; readonly content: ReactNode };
}) {
  const [draft, setDraft] = useState("");

  const addDraft = () => {
    const incoming = draft
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && !labels.includes(item));
    setDraft("");
    if (incoming.length > 0) onChange([...labels, ...incoming]);
  };

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={
          trigger?.label ?? (labels.length === 0 ? "Labels" : `Labels, ${labels.join(", ")}`)
        }
        className={cn(className, "max-w-56", labels.length > 0 ? "text-fg" : "text-fg-muted")}
      >
        {trigger?.content ?? (
          <>
            <Icon icon={TagIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <span className="min-w-0 truncate">{labels[0] ?? "Labels"}</span>
            {labels.length > 1 && (
              <span className="shrink-0 text-fg-muted">+{labels.length - 1}</span>
            )}
          </>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-60 outline-none"
        >
          <Popover.Popup aria-label="Labels" className={cn(POPOVER_CLASS, "w-64 space-y-2.5")}>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addDraft();
                  }
                }}
                placeholder="Add label…"
                className="h-7 min-w-0 flex-1 rounded-control border border-edge bg-panel px-2 text-label text-fg outline-none placeholder:text-fg-faint focus-visible:shadow-focus"
              />
              <button
                type="button"
                tabIndex={0}
                aria-label="Add label"
                disabled={draft.trim().length === 0}
                onClick={addDraft}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-control border border-edge bg-panel text-fg-secondary outline-none transition-colors hover:bg-raised hover:text-fg focus-visible:shadow-focus disabled:opacity-40"
              >
                <Icon icon={PlusIcon} className="size-[0.9375rem]" />
              </button>
            </div>
            {labels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {labels.map((label) => (
                  <span
                    key={label}
                    className="inline-flex h-7 max-w-full items-center gap-0.5 rounded-chip border border-edge bg-panel pl-2 text-meta text-fg-secondary"
                  >
                    <span className="min-w-0 truncate">{label}</span>
                    <button
                      type="button"
                      tabIndex={0}
                      aria-label={`Remove ${label}`}
                      onClick={() => onChange(labels.filter((item) => item !== label))}
                      className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
                    >
                      <Icon icon={XIcon} className="size-[0.6875rem]" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
