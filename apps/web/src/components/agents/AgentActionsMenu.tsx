import { Menu } from "@base-ui/react/menu";
import {
  Copy as CopyIcon,
  Dollar as DollarIcon,
  TrashTwo as TrashTwoIcon,
  Filter as FilterIcon,
  Dots as DotsIcon,
  Pin as PinIcon,
  MapPinOff as MapPinOffIcon,
  UserCircle as UserCircleIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import {
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentCostPopover } from "./AgentCostPopover.tsx";
import { summarizeAgentCost } from "./agentCost.ts";

export interface AgentMenuHandlers {
  readonly onOpenProfile: () => void;
  readonly onRequestRemove: () => void;
  readonly isFiltered?: boolean;
  readonly onToggleFilter?: () => void;
}

type ActionEntry =
  | {
      readonly kind: "item";
      readonly id: string;
      readonly label: string;
      readonly icon: UiIcon;
      readonly danger?: boolean;
      readonly onSelect: () => void;
    }
  | { readonly kind: "separator"; readonly id: string };

const buildAgentMenuEntries = (
  agent: Agent,
  togglePin: () => void,
  handlers: AgentMenuHandlers,
): ReadonlyArray<ActionEntry> => [
  {
    kind: "item",
    id: "pin",
    label: agent.pinned ? "Unpin" : "Pin",
    icon: agent.pinned ? MapPinOffIcon : PinIcon,
    onSelect: togglePin,
  },
  {
    kind: "item",
    id: "profile",
    label: "Profile",
    icon: UserCircleIcon,
    onSelect: handlers.onOpenProfile,
  },
  ...(handlers.onToggleFilter !== undefined
    ? [
        {
          kind: "item" as const,
          id: "filter",
          label: handlers.isFiltered ? "Clear thread filter" : "Filter threads",
          icon: FilterIcon,
          onSelect: handlers.onToggleFilter,
        },
      ]
    : []),
  {
    kind: "item",
    id: "copy-path",
    label: "Copy path",
    icon: CopyIcon,
    onSelect: () => {
      void navigator.clipboard?.writeText(agent.projectPath);
    },
  },
  { kind: "separator", id: "sep-danger" },
  {
    kind: "item",
    id: "remove",
    label: "Remove agent",
    icon: TrashTwoIcon,
    danger: true,
    onSelect: handlers.onRequestRemove,
  },
];

export function AgentContextMenuContent({
  agent,
  handlers,
}: {
  readonly agent: Agent;
  readonly handlers: AgentMenuHandlers;
}) {
  const { updateAgent } = useWorkspaceActions();
  const entries = buildAgentMenuEntries(
    agent,
    () => void updateAgent(agent.id, { pinned: !agent.pinned }),
    handlers,
  );

  return (
    <ContextMenuPopup label={`${agent.name} actions`}>
      {entries.map((entry) =>
        entry.kind === "separator" ? (
          <ContextMenuSeparator key={entry.id} />
        ) : (
          <ContextMenuItem key={entry.id} danger={entry.danger === true} onClick={entry.onSelect}>
            <Icon icon={entry.icon} className={entry.danger ? "" : "text-fg-muted"} />
            {entry.label}
          </ContextMenuItem>
        ),
      )}
    </ContextMenuPopup>
  );
}

export function AgentHeaderMenu({
  agent,
  primaryThread,
  delegations,
  handlers,
}: {
  readonly agent: Agent;
  readonly primaryThread: Thread;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly handlers: AgentMenuHandlers;
}) {
  const { updateAgent } = useWorkspaceActions();
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const providers = useWorkspaceSelector((s) => s.providers);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [costOpen, setCostOpen] = useState(false);
  const cost = summarizeAgentCost({
    agent,
    primaryThread,
    delegations,
    agents,
    threads,
    providers,
  });
  const entries = buildAgentMenuEntries(
    agent,
    () => void updateAgent(agent.id, { pinned: !agent.pinned }),
    handlers,
  );

  return (
    <>
      <Menu.Root>
        <Tooltip content={`${agent.name} options`}>
          <Menu.Trigger
            ref={triggerRef}
            aria-label={`${agent.name} options`}
            className={buttonClass(
              "ghost",
              "icon",
              "data-popup-open:bg-(--wash) data-popup-open:text-fg [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-x-0 [@media(pointer:coarse)]:after:-inset-y-2",
            )}
          >
            <Icon icon={DotsIcon} />
          </Menu.Trigger>
        </Tooltip>
        <MenuPopup label={`${agent.name} actions`} align="end">
          <Menu.Item onClick={() => setCostOpen(true)} className={MENU_ITEM_CLASS}>
            <Icon icon={DollarIcon} className="text-fg-muted" />
            <span className="flex-1">Cost</span>
            <span className="pl-4 text-fg-muted tabular-nums">{cost.totalLabel}</span>
          </Menu.Item>
          <MenuSeparator />
          {entries.map((entry) =>
            entry.kind === "separator" ? (
              <MenuSeparator key={entry.id} />
            ) : (
              <Menu.Item
                key={entry.id}
                onClick={entry.onSelect}
                className={entry.danger ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS}
              >
                <Icon icon={entry.icon} className={entry.danger ? "" : "text-fg-muted"} />
                {entry.label}
              </Menu.Item>
            ),
          )}
        </MenuPopup>
      </Menu.Root>
      <AgentCostPopover
        cost={cost}
        anchor={triggerRef}
        open={costOpen}
        onOpenChange={setCostOpen}
      />
    </>
  );
}
