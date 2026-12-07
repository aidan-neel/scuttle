import { Menu } from "@base-ui/react/menu";
import {
  ArrowLeftRight as ArrowLeftRightIcon,
  Chat as ChatIcon,
  Check as CheckIcon,
  Copy as CopyIcon,
  Dots as DotsIcon,
  Pencil as PencilIcon,
  Stop as StopIcon,
  TrashTwo as TrashTwoIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { useRef } from "react";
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

export interface ThreadRowActions {
  readonly open: (threadId: Thread["id"]) => void;
  readonly settle: (thread: Thread) => void;
  readonly stop: (threadId: Thread["id"]) => void;
  readonly remove: (thread: Thread) => void;
  readonly rename: (thread: Thread) => void;
  readonly openWorkers: (thread: Thread) => void;
  readonly moveEnvironment: (thread: Thread) => void;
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
  thread: Thread,
  actions: ThreadRowActions,
  workerCount: number,
): ReadonlyArray<ThreadMenuEntry> => {
  const busy = thread.status.kind === "running" || thread.status.kind === "needs-input";
  const workers: ReadonlyArray<ThreadMenuEntry> =
    workerCount > 0
      ? [
          {
            kind: "item",
            id: "workers",
            label: "Workers",
            icon: UsersIcon,
            detail: String(workerCount),
            onSelect: () => actions.openWorkers(thread),
          },
        ]
      : [];

  return [
    {
      kind: "item",
      id: "open",
      label: "Open thread",
      icon: ChatIcon,
      onSelect: () => actions.open(thread.id),
    },
    ...workers,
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
    {
      kind: "item",
      id: "move-environment",
      label: "Move to environment…",
      icon: ArrowLeftRightIcon,
      disabled: busy,
      ...(busy ? { detail: "Running" } : {}),
      onSelect: () => actions.moveEnvironment(thread),
    },
    busy
      ? {
          kind: "item",
          id: "stop",
          label: "Stop turn",
          icon: StopIcon,
          onSelect: () => actions.stop(thread.id),
        }
      : {
          kind: "item",
          id: "settle",
          label: "Settle thread",
          icon: CheckIcon,
          removesRow: true,
          onSelect: () => actions.settle(thread),
        },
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
  readonly thread: Thread;
  readonly actions: ThreadRowActions;
  readonly workerCount: number;
}

export function ThreadContextMenuContent({ thread, actions, workerCount }: ThreadMenuProps) {
  return (
    <ContextMenuPopup label={`${thread.title} actions`}>
      {threadMenuEntries(thread, actions, workerCount).map((entry) =>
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

// An item that removes the row runs once the menu has closed, with focus back on its trigger, so the
// row's own focus handoff applies. Run while open, the modal menu pulls focus back into itself and
// then unmounts with the row, dropping focus to <body>.
export function ThreadRowMenu({ thread, actions, workerCount }: ThreadMenuProps) {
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
    <Menu.Root onOpenChangeComplete={runAfterClose}>
      <Tooltip content="Thread options">
        <Menu.Trigger
          ref={triggerRef}
          aria-label={`${thread.title} options`}
          className={buttonClass(
            "ghost",
            "icon-sm",
            "data-popup-open:bg-(--wash) data-popup-open:text-fg",
          )}
        >
          <Icon icon={DotsIcon} />
        </Menu.Trigger>
      </Tooltip>
      <MenuPopup label={`${thread.title} actions`} popupRef={popupRef}>
        {threadMenuEntries(thread, actions, workerCount).map((entry) =>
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
