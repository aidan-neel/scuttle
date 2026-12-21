import { ContextMenu } from "@base-ui/react/context-menu";
import {
  Copy as CopyIcon,
  Play as PlayIcon,
  PanelRightOpen as PanelRightOpenIcon,
  TrashTwo as TrashTwoIcon,
  User as UserIcon,
} from "@mynaui/icons-react";
import type { AgentIssue } from "@scuttle/contracts";
import { type ReactNode, useRef } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuSubmenu,
  MenuRadioItem,
} from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { agentChoices } from "@/lib/fleetSelectors.ts";
import { useIssueCardMenuActions } from "./IssueCardMenuProvider.tsx";
import {
  ISSUE_PRIORITY_META,
  ISSUE_PRIORITY_ORDER,
  ISSUE_STATE_META,
  ISSUE_STATE_ORDER,
} from "./issueMeta.ts";
import { issueRunner } from "./useRunIssue.ts";

const ASSIGN_TO_YOU = "user";
const UNASSIGN = "unassigned";

interface IssueCardContextMenuProps {
  readonly issue: AgentIssue;
  readonly onOpen: (issue: AgentIssue) => void;
  readonly children: ReactNode;
}

export function IssueCardContextMenu({ issue, onOpen, children }: IssueCardContextMenuProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const card = () => triggerRef.current?.querySelector<HTMLElement>("[data-issue-card]") ?? null;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        ref={triggerRef}
        className="block shrink-0 data-popup-open:*:bg-raised data-popup-open:*:inset-ring-1 data-popup-open:*:inset-ring-edge-strong"
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenuPopup label={`${issue.key} actions`} className="min-w-48">
        <IssueCardMenuItems issue={issue} onOpen={onOpen} card={card} />
      </ContextMenuPopup>
    </ContextMenu.Root>
  );
}

function IssueCardMenuItems({
  issue,
  onOpen,
  card,
}: {
  readonly issue: AgentIssue;
  readonly onOpen: (issue: AgentIssue) => void;
  readonly card: () => HTMLElement | null;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const { startingIds, run, copy, requestDelete } = useIssueCardMenuActions();
  const runner = issueRunner(issue, agents);
  const starting = startingIds.has(issue.id);

  return (
    <>
      <ContextMenuItem onClick={() => onOpen(issue)}>
        <Icon icon={PanelRightOpenIcon} className="text-fg-muted" />
        Open issue
      </ContextMenuItem>
      {runner !== undefined && (
        <ContextMenuItem disabled={starting} onClick={() => run(issue, runner)}>
          <Icon icon={PlayIcon} className="text-fg-muted" />
          <span className="max-w-52 truncate">
            {starting ? "Starting…" : `Run with ${runner.name}`}
          </span>
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <StatusSubmenu issue={issue} />
      <PrioritySubmenu issue={issue} />
      <AssignSubmenu issue={issue} />
      <ContextMenuSeparator />
      <ContextMenuItem onClick={() => copy(issue.key)}>
        <Icon icon={CopyIcon} className="text-fg-muted" />
        Copy key
      </ContextMenuItem>
      <ContextMenuItem onClick={() => copy(issue.title)}>
        <Icon icon={CopyIcon} className="text-fg-muted" />
        Copy title
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem danger onClick={() => requestDelete(issue, card())}>
        <Icon icon={TrashTwoIcon} />
        Delete issue
      </ContextMenuItem>
    </>
  );
}

function StatusSubmenu({ issue }: { readonly issue: AgentIssue }) {
  const { patch } = useIssueCardMenuActions();
  const current = ISSUE_STATE_META[issue.state];

  return (
    <ContextMenuSubmenu
      label="Status"
      trigger={
        <>
          <Icon icon={current.icon} className={cn("size-[0.9375rem]", current.iconClass)} />
          Status
        </>
      }
    >
      <ContextMenu.RadioGroup
        value={issue.state}
        onValueChange={(value) => {
          const state = ISSUE_STATE_ORDER.find((candidate) => candidate === value);
          if (state !== undefined && state !== issue.state) patch(issue, { state });
        }}
      >
        {ISSUE_STATE_ORDER.map((state) => {
          const meta = ISSUE_STATE_META[state];

          return (
            <MenuRadioItem key={state} value={state}>
              <Icon icon={meta.icon} className={cn("size-[0.9375rem]", meta.iconClass)} />
              {meta.label}
            </MenuRadioItem>
          );
        })}
      </ContextMenu.RadioGroup>
    </ContextMenuSubmenu>
  );
}

function PrioritySubmenu({ issue }: { readonly issue: AgentIssue }) {
  const { patch } = useIssueCardMenuActions();
  const current = ISSUE_PRIORITY_META[issue.priority];

  return (
    <ContextMenuSubmenu
      label="Priority"
      trigger={
        <>
          <Icon icon={current.icon} className={cn("size-[0.9375rem]", current.iconClass)} />
          Priority
        </>
      }
    >
      <ContextMenu.RadioGroup
        value={issue.priority}
        onValueChange={(value) => {
          const priority = ISSUE_PRIORITY_ORDER.find((candidate) => candidate === value);
          if (priority !== undefined && priority !== issue.priority) patch(issue, { priority });
        }}
      >
        {ISSUE_PRIORITY_ORDER.map((priority) => {
          const meta = ISSUE_PRIORITY_META[priority];

          return (
            <MenuRadioItem key={priority} value={priority}>
              <Icon icon={meta.icon} className={cn("size-[0.9375rem]", meta.iconClass)} />
              {meta.label}
            </MenuRadioItem>
          );
        })}
      </ContextMenu.RadioGroup>
    </ContextMenuSubmenu>
  );
}

function AssignSubmenu({ issue }: { readonly issue: AgentIssue }) {
  const agents = agentChoices(useWorkspaceSelector((s) => s.agents));
  const { patch } = useIssueCardMenuActions();
  const { assignee } = issue;
  const current = assignee.kind === "agent" ? assignee.agentId : assignee.kind;

  const assign = (value: unknown) => {
    if (value === current) return;

    if (value === ASSIGN_TO_YOU || value === UNASSIGN) {
      patch(issue, { assignee: { kind: value } });
      return;
    }

    const agent = agents.find((candidate) => candidate.id === value);
    if (agent !== undefined) patch(issue, { assignee: { kind: "agent", agentId: agent.id } });
  };

  return (
    <ContextMenuSubmenu
      label="Assign"
      className="max-w-64 min-w-48"
      trigger={
        <>
          <Icon icon={UserIcon} className="text-fg-muted" />
          Assign
        </>
      }
    >
      <ContextMenu.RadioGroup value={current} onValueChange={assign}>
        <MenuRadioItem value={ASSIGN_TO_YOU}>
          <Icon icon={UserIcon} className="size-[0.9375rem] text-fg-secondary" />
          Assign to you
        </MenuRadioItem>
        {agents.length > 0 && <ContextMenuSeparator />}
        {agents.map((agent) => (
          <MenuRadioItem key={agent.id} value={agent.id}>
            <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
            <span className="min-w-0 truncate">{agent.name}</span>
          </MenuRadioItem>
        ))}
        <ContextMenuSeparator />
        <MenuRadioItem value={UNASSIGN}>
          <Icon icon={UserIcon} className="size-[0.9375rem] text-fg-faint" />
          Unassign
        </MenuRadioItem>
      </ContextMenu.RadioGroup>
    </ContextMenuSubmenu>
  );
}
