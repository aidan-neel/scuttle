import { Menu } from "@base-ui/react/menu";
import {
  ArrowLeftRight as ArrowLeftRightIcon,
  Copy as CopyIcon,
  Eye as EyeIcon,
  EyeOff as EyeOffIcon,
  ChartBar as ChartBarIcon,
  TrashTwo as TrashTwoIcon,
  Filter as FilterIcon,
  Dots as DotsIcon,
  Pin as PinIcon,
  MapPinOff as MapPinOffIcon,
  UserCircle as UserCircleIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import type { Agent, Thread } from "@scuttle/contracts";
import { type ReactNode, useRef, useState } from "react";
import { useFleet } from "@/lib/fleet.tsx";
import { warmLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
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
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { useThreadFilter } from "@/components/shell/threadFilter.tsx";
import { useHiddenAgentIds } from "@/lib/hiddenAgents.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { AgentTokensPopover } from "./AgentTokensPopover.tsx";
import { useAgentTokens, tokenLabel } from "./useAgentTokens.ts";
import { useAgentWorkers } from "./agentWorkers.ts";

interface AgentMenuHandlers {
  readonly onOpenProfile: (opener: HTMLElement | null) => void;
  readonly onRequestRemove: () => void;
  readonly onOpenWorkers: () => void;
  readonly onToggleHidden: () => void;
}

type ActionEntry =
  | {
      readonly kind: "item";
      readonly id: string;
      readonly label: string;
      readonly icon: UiIcon;
      readonly detail?: string;
      readonly danger?: boolean;
      readonly onSelect: () => void;
    }
  | { readonly kind: "separator"; readonly id: string };

function useAgentMenuEntries(
  agent: Agent,
  handlers: AgentMenuHandlers,
  opener: () => HTMLElement | null,
): ReadonlyArray<ActionEntry> {
  const { updateAgent } = useWorkspaceActions();
  const workerCount = useAgentWorkers(agent).length;
  const threadFilter = useThreadFilter();
  const isHidden = useHiddenAgentIds().has(agent.id);
  const isFiltered = threadFilter.projectId === agent.projectId;
  const projectEntries: ReadonlyArray<ActionEntry> =
    agent.kind === "orchestrator"
      ? []
      : [
          {
            kind: "item",
            id: "filter",
            label: isFiltered ? "Show all projects" : "Show only this project",
            icon: FilterIcon,
            onSelect: () => threadFilter.setProjectId(isFiltered ? null : agent.projectId),
          },
          {
            kind: "item",
            id: "copy-path",
            label: "Copy path",
            icon: CopyIcon,
            onSelect: () => {
              void navigator.clipboard?.writeText(agent.projectPath);
            },
          },
        ];

  return [
    {
      kind: "item",
      id: "pin",
      label: agent.pinned ? "Unpin" : "Pin",
      icon: agent.pinned ? MapPinOffIcon : PinIcon,
      onSelect: () => void updateAgent(agent.id, { pinned: !agent.pinned }),
    },
    {
      kind: "item",
      id: "profile",
      label: "Profile",
      icon: UserCircleIcon,
      onSelect: () => handlers.onOpenProfile(opener()),
    },
    {
      kind: "item",
      id: "workers",
      label: "Workers",
      icon: UsersIcon,
      detail: String(workerCount),
      onSelect: handlers.onOpenWorkers,
    },
    ...projectEntries,
    { kind: "separator", id: "sep-danger" },
    {
      kind: "item",
      id: "hide",
      label: isHidden ? "Show in sidebar" : "Hide from sidebar",
      icon: isHidden ? EyeIcon : EyeOffIcon,
      onSelect: handlers.onToggleHidden,
    },
    {
      kind: "item",
      id: "remove",
      label: "Remove agent",
      icon: TrashTwoIcon,
      danger: true,
      onSelect: handlers.onRequestRemove,
    },
  ];
}

function EntryContent({ entry }: { readonly entry: Extract<ActionEntry, { kind: "item" }> }) {
  return (
    <>
      <Icon icon={entry.icon} className={entry.danger ? "" : "text-fg-muted"} />
      {entry.detail === undefined ? (
        entry.label
      ) : (
        <>
          <span className="flex-1">{entry.label}</span>
          <span className="pl-4 text-fg-muted tabular-nums">{entry.detail}</span>
        </>
      )}
    </>
  );
}

export function AgentContextMenuContent({
  children,
  agent,
  handlers,
  opener,
}: {
  readonly agent: Agent;
  readonly handlers: AgentMenuHandlers;
  readonly children?: ReactNode;
  /** The row the menu opened on, which takes focus back from a dialog its items open. */
  readonly opener: () => HTMLElement | null;
}) {
  return (
    <ContextMenuPopup label={`${agent.name} actions`}>
      {children}
      <ContextEntries agent={agent} handlers={handlers} opener={opener} />
    </ContextMenuPopup>
  );
}

/** Mounts with the popup, so a closed row never subscribes to the whole workspace for its worker count. */
function ContextEntries({
  agent,
  handlers,
  opener,
}: {
  readonly agent: Agent;
  readonly handlers: AgentMenuHandlers;
  readonly opener: () => HTMLElement | null;
}) {
  const entries = useAgentMenuEntries(agent, handlers, opener);

  return entries.map((entry) =>
    entry.kind === "separator" ? (
      <ContextMenuSeparator key={entry.id} />
    ) : (
      <ContextMenuItem key={entry.id} danger={entry.danger === true} onClick={entry.onSelect}>
        <EntryContent entry={entry} />
      </ContextMenuItem>
    ),
  );
}

function HeaderEntries({
  agent,
  handlers,
  opener,
}: {
  readonly agent: Agent;
  readonly handlers: AgentMenuHandlers;
  readonly opener: () => HTMLElement | null;
}) {
  const entries = useAgentMenuEntries(agent, handlers, opener);

  return entries.map((entry) =>
    entry.kind === "separator" ? (
      <MenuSeparator key={entry.id} />
    ) : (
      <Menu.Item
        key={entry.id}
        onClick={entry.onSelect}
        className={entry.danger ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS}
      >
        <EntryContent entry={entry} />
      </Menu.Item>
    ),
  );
}

export function AgentHeaderMenu({
  agent,
  primaryThread,
  handlers,
}: {
  readonly agent: Agent;
  readonly primaryThread: Thread;
  readonly handlers: AgentMenuHandlers;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const { hasMultipleEnvironments } = useFleet();
  const [moveOpen, setMoveOpen] = useState(false);
  const tokens = useAgentTokens(agent.id, menuOpen || tokensOpen);

  return (
    <>
      <Menu.Root modal={false} onOpenChange={setMenuOpen}>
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
          <Menu.Item onClick={() => setTokensOpen(true)} className={MENU_ITEM_CLASS}>
            <Icon icon={ChartBarIcon} className="text-fg-muted" />
            <span className="flex-1">Tokens</span>
            <span
              className="pl-4 text-fg-muted tabular-nums"
              title={
                tokens.kind === "ready" && tokens.report.models.length
                  ? tokens.report.totals.processedTokens.toLocaleString()
                  : undefined
              }
            >
              {tokenLabel(tokens)}
            </span>
          </Menu.Item>
          {agent.kind !== "orchestrator" && hasMultipleEnvironments && (
            <Menu.Item
              onClick={() => setMoveOpen(true)}
              onPointerEnter={warmLinkedEnvironments}
              onFocus={warmLinkedEnvironments}
              className={MENU_ITEM_CLASS}
            >
              <Icon icon={ArrowLeftRightIcon} className="text-fg-muted" />
              <span className="flex-1">Move to another machine…</span>
            </Menu.Item>
          )}
          <MenuSeparator />
          <HeaderEntries agent={agent} handlers={handlers} opener={() => triggerRef.current} />
        </MenuPopup>
      </Menu.Root>
      <AgentTokensPopover
        primaryThread={primaryThread}
        tokens={tokens}
        anchor={triggerRef}
        open={tokensOpen}
        onOpenChange={setTokensOpen}
      />
      <LazyMount when={moveOpen} onDismiss={() => setMoveOpen(false)}>
        <LazyMoveEnvironmentDialog
          subject={{ kind: "bot", agent, thread: primaryThread }}
          open={moveOpen}
          onOpenChange={setMoveOpen}
        />
      </LazyMount>
    </>
  );
}
