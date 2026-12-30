import { Menu } from "@base-ui/react/menu";
import {
  AlarmClockSnooze as AlarmClockSnoozeIcon,
  AlarmClockX as AlarmClockXIcon,
  Archive as ArchiveIcon,
  ArrowLeftRight as ArrowLeftRightIcon,
  Bookmark as BookmarkIcon,
  BookmarkMinus as BookmarkMinusIcon,
  Chat as ChatIcon,
  ChatCheck as ChatCheckIcon,
  ChatDots as ChatDotsIcon,
  Check as CheckIcon,
  InboxUp as InboxUpIcon,
  Copy as CopyIcon,
  Dots as DotsIcon,
  Pencil as PencilIcon,
  Rocket as RocketIcon,
  Stop as StopIcon,
  TrashTwo as TrashTwoIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import type { CloudThread, OrganizeThreadInput, Thread } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { useRef, useState } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import {
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { focusIsLost } from "@/lib/editorReturnFocus.ts";

export type ThreadSubject = Thread | CloudThread;

export const isCloudThread = (thread: ThreadSubject): thread is CloudThread =>
  "bindingVersion" in thread;

export interface ThreadRowActions {
  readonly open: (threadId: string) => void;
  readonly settle: (thread: ThreadSubject) => void;
  readonly stop: (thread: Thread) => void;
  readonly remove: (thread: ThreadSubject) => void;
  readonly rename: (thread: ThreadSubject) => void;
  readonly openWorkers: (thread: Thread) => void;
  readonly moveEnvironment: (thread: ThreadSubject) => void;
  readonly promoteToBot: (thread: Thread) => void;
  readonly organize: (thread: ThreadSubject, input: OrganizeThreadInput) => void;
  readonly snooze: (thread: Thread) => void;
}

type ThreadMenuEntry =
  | {
      readonly kind: "item";
      readonly id: string;
      readonly label: string;
      readonly icon: UiIcon;
      readonly detail?: string;
      readonly danger?: boolean;
      readonly disabled?: boolean;
      readonly removesRow?: boolean;
      readonly onSelect: () => void;
    }
  | { readonly kind: "separator"; readonly id: string };

export const threadMenuEntries = (
  thread: ThreadSubject,
  actions: ThreadRowActions,
  workerCount: number,
  promotable: boolean,
  showMove = true,
): ReadonlyArray<ThreadMenuEntry> => {
  const cloud = isCloudThread(thread);
  const status = cloud ? null : thread.status;
  const busy = status !== null && isThreadBusy(status);
  const waiting = status?.kind === "needs-input";
  const workers: ReadonlyArray<ThreadMenuEntry> =
    !cloud && workerCount > 0
      ? [
          {
            kind: "item",
            id: "workers",
            label: "Workers",
            icon: UsersIcon,
            detail: String(workerCount),
            onSelect: () => {
              if (!cloud) actions.openWorkers(thread);
            },
          },
        ]
      : [];

  const promote: ReadonlyArray<ThreadMenuEntry> =
    !cloud && promotable
      ? [
          {
            kind: "item",
            id: "promote-to-bot",
            label: "Promote to agent…",
            icon: RocketIcon,
            disabled: busy || waiting,
            ...(waiting ? { detail: "Waiting for you" } : busy ? { detail: "Running" } : {}),
            onSelect: () => {
              if (!cloud) actions.promoteToBot(thread);
            },
          },
        ]
      : [];

  const snoozed = !cloud && thread.snoozedUntil !== undefined;
  const archived = thread.archivedAt != null;
  const pinned = thread.pinnedAt != null;
  const unread = thread.unreadAt != null;
  const settled = cloud && thread.settledAt != null;
  const snooze: ReadonlyArray<ThreadMenuEntry> = cloud
    ? []
    : [
        snoozed
          ? {
              kind: "item",
              id: "unsnooze",
              label: "Unsnooze",
              icon: AlarmClockXIcon,
              removesRow: true,
              onSelect: () => {
                if (!cloud) actions.organize(thread, { action: "unsnooze" });
              },
            }
          : {
              kind: "item",
              id: "snooze",
              label: "Snooze…",
              icon: AlarmClockSnoozeIcon,
              disabled: status?.kind === "needs-input",
              onSelect: () => {
                if (!cloud) actions.snooze(thread);
              },
            },
      ];
  const triage: ReadonlyArray<ThreadMenuEntry> = [
    pinned
      ? {
          kind: "item",
          id: "unpin",
          label: "Unpin thread",
          icon: BookmarkMinusIcon,
          onSelect: () => actions.organize(thread, { action: "unpin" }),
        }
      : {
          kind: "item",
          id: "pin",
          label: "Pin thread",
          icon: BookmarkIcon,
          onSelect: () => actions.organize(thread, { action: "pin" }),
        },
    ...snooze,
    unread
      ? {
          kind: "item",
          id: "mark-read",
          label: "Mark as read",
          icon: ChatCheckIcon,
          onSelect: () => actions.organize(thread, { action: "mark_read" }),
        }
      : {
          kind: "item",
          id: "mark-unread",
          label: "Mark as unread",
          icon: ChatDotsIcon,
          onSelect: () => actions.organize(thread, { action: "mark_unread" }),
        },
    {
      kind: "item",
      id: archived ? "unarchive" : "archive",
      label: archived ? "Unarchive" : "Archive",
      icon: archived ? InboxUpIcon : ArchiveIcon,
      removesRow: true,
      onSelect: () => actions.organize(thread, { action: archived ? "unarchive" : "archive" }),
    },
  ];

  const move: ReadonlyArray<ThreadMenuEntry> = showMove
    ? [
        {
          kind: "item",
          id: "move-environment",
          label: "Move to another machine…",
          icon: ArrowLeftRightIcon,
          onSelect: () => actions.moveEnvironment(thread),
        },
      ]
    : [];

  const finish: ReadonlyArray<ThreadMenuEntry> = settled
    ? [
        {
          kind: "item",
          id: "reopen",
          label: "Reopen thread",
          icon: InboxUpIcon,
          removesRow: true,
          onSelect: () => actions.organize(thread, { action: "unsettle" }),
        },
      ]
    : busy
      ? [
          {
            kind: "item",
            id: "stop",
            label: "Stop turn",
            icon: StopIcon,
            onSelect: () => {
              if (!cloud) actions.stop(thread);
            },
          },
        ]
      : [
          {
            kind: "item",
            id: "settle",
            label: "Settle thread",
            icon: CheckIcon,
            removesRow: true,
            onSelect: () => actions.settle(thread),
          },
        ];

  return [
    {
      kind: "item",
      id: "open",
      label: "Open thread",
      icon: ChatIcon,
      onSelect: () => actions.open(thread.id),
    },
    ...workers,
    { kind: "separator", id: "sep-triage" },
    ...triage,
    { kind: "separator", id: "sep-edit" },
    {
      kind: "item",
      id: "rename",
      label: "Rename thread",
      icon: PencilIcon,
      onSelect: () => actions.rename(thread),
    },
    {
      kind: "item",
      id: "copy-title",
      label: "Copy title",
      icon: CopyIcon,
      onSelect: () => {
        void navigator.clipboard?.writeText(thread.title);
      },
    },
    ...move,
    ...promote,
    ...finish,
    { kind: "separator", id: "sep-danger" },
    {
      kind: "item",
      id: "delete",
      label: "Delete thread",
      icon: TrashTwoIcon,
      danger: true,
      onSelect: () => actions.remove(thread),
    },
  ];
};

function EntryContent({ entry }: { readonly entry: Extract<ThreadMenuEntry, { kind: "item" }> }) {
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

interface ThreadMenuProps {
  readonly thread: ThreadSubject;
  readonly actions: ThreadRowActions;
  readonly workerCount: number;
  readonly promotable: boolean;
  readonly showMove?: boolean;
}

export function ThreadContextMenuContent({
  thread,
  actions,
  workerCount,
  promotable,
  showMove = true,
}: ThreadMenuProps) {
  return (
    <ContextMenuPopup label={`${thread.title} actions`}>
      {threadMenuEntries(thread, actions, workerCount, promotable, showMove).map((entry) =>
        entry.kind === "separator" ? (
          <ContextMenuSeparator key={entry.id} />
        ) : (
          <ContextMenuItem
            key={entry.id}
            danger={entry.danger === true}
            disabled={entry.disabled === true}
            onClick={entry.onSelect}
          >
            <EntryContent entry={entry} />
          </ContextMenuItem>
        ),
      )}
    </ContextMenuPopup>
  );
}

const TRIGGER_CLASS = "data-popup-open:bg-(--wash) data-popup-open:text-fg";

/**
 * The row's options button, holding its menu back until the row is used: a sidebar of many rows
 * would otherwise mount a menu root, trigger and portal for every one of them on boot. A mouse
 * hover or the click itself engages it, so the first click on the placeholder opens the menu.
 */
export function ThreadRowOptions({
  thread,
  actions,
  workerCount,
  promotable,
  showMove = true,
}: ThreadMenuProps) {
  const [engaged, setEngaged] = useState(false);
  const [opened, setOpened] = useState(false);

  if (engaged) {
    return (
      <ThreadRowMenu
        thread={thread}
        actions={actions}
        workerCount={workerCount}
        promotable={promotable}
        showMove={showMove}
        defaultOpen={opened}
      />
    );
  }

  return (
    <button
      type="button"
      tabIndex={0}
      aria-label={`${thread.title} options`}
      aria-haspopup="menu"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setEngaged(true);
      }}
      onClick={() => {
        setOpened(true);
        setEngaged(true);
      }}
      className={buttonClass("ghost", "icon-sm", TRIGGER_CLASS)}
    >
      <Icon icon={DotsIcon} />
    </button>
  );
}

// An item that removes the row runs once the menu has closed, with focus back on its trigger, so the
// row's own focus handoff applies. Run while the menu is open, it unmounts with the row and drops
// focus to <body>.
export function ThreadRowMenu({
  thread,
  actions,
  workerCount,
  promotable,
  showMove = true,
  defaultOpen = false,
}: ThreadMenuProps & { readonly defaultOpen?: boolean }) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const afterCloseRef = useRef<(() => void) | null>(null);

  const runAfterClose = (open: boolean) => {
    const run = afterCloseRef.current;
    if (open || run === null) return;
    afterCloseRef.current = null;
    if (focusIsLost() || popupRef.current?.contains(document.activeElement) === true) {
      triggerRef.current?.focus();
    }
    run();
  };

  return (
    <Menu.Root modal={false} onOpenChangeComplete={runAfterClose} defaultOpen={defaultOpen}>
      <Tooltip content="Thread options">
        <Menu.Trigger
          ref={triggerRef}
          aria-label={`${thread.title} options`}
          className={buttonClass("ghost", "icon-sm", TRIGGER_CLASS)}
        >
          <Icon icon={DotsIcon} />
        </Menu.Trigger>
      </Tooltip>
      <MenuPopup label={`${thread.title} actions`} popupRef={popupRef}>
        {threadMenuEntries(thread, actions, workerCount, promotable, showMove).map((entry) =>
          entry.kind === "separator" ? (
            <MenuSeparator key={entry.id} />
          ) : (
            <Menu.Item
              key={entry.id}
              disabled={entry.disabled === true}
              onClick={() => {
                if (entry.removesRow === true) afterCloseRef.current = entry.onSelect;
                else entry.onSelect();
              }}
              className={entry.danger ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS}
            >
              <EntryContent entry={entry} />
            </Menu.Item>
          ),
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
