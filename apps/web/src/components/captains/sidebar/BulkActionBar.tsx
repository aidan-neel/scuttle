import { Menu } from "@base-ui/react/menu";
import {
  Archive,
  CheckCircle,
  Folder as FolderIcon,
  Pin,
  TrashTwo,
  Users,
  X,
} from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { BulkTagPicker } from "./BulkTagPicker.tsx";
import { type ThreadChange, useSidebar } from "./sidebarContext.ts";

export function BulkActionBar({ threads }: { readonly threads: ReadonlyArray<Thread> }) {
  const { actions, captains, confirm, folders, selection, tags } = useSidebar();
  const [busy, setBusy] = useState(false);

  if (threads.length === 0) return null;

  const ids = threads.map((thread) => thread.id);
  const allPinned = threads.every(
    (thread) => thread.pinned === true || thread.pinnedAt !== undefined,
  );
  const applied = new Set(
    tags.filter((tag) => threads.every((thread) => thread.tags?.includes(tag) === true)),
  );

  const change = async (next: ThreadChange, keepSelection = false) => {
    setBusy(true);
    const done = await actions.changeThreads(ids, next);
    setBusy(false);
    if (done && !keepSelection) selection.clear();
  };

  return (
    <div
      role="toolbar"
      aria-label="Selected threads"
      className="absolute inset-x-2 bottom-14 z-10 animate-popover-in rounded-card bg-menu p-1 shadow-menu motion-reduce:animate-none"
    >
      <div className="flex h-7 items-center justify-between pl-2">
        <span aria-live="polite" className="text-label font-semibold text-fg tabular-nums">
          {threads.length} selected
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Clear selection"
          onClick={selection.clear}
          className="mr-0.5 text-fg-muted"
        >
          <Icon icon={X} />
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <BulkTagPicker
          tags={tags}
          applied={applied}
          disabled={busy}
          onToggle={(tag, remove) => void change({ action: "tag", tag, remove }, true)}
        />
        <BulkMenu icon={FolderIcon} label="Folder" disabled={busy}>
          {folders.map((folder) => (
            <Menu.Item
              key={folder.id}
              onClick={() => void change({ action: "folder", folderId: folder.id })}
              className={MENU_ITEM_CLASS}
            >
              <span className="truncate">{folder.name}</span>
            </Menu.Item>
          ))}
          {folders.length > 0 && <MenuSeparator />}
          <Menu.Item
            onClick={() => void change({ action: "folder", folderId: null })}
            className={MENU_ITEM_CLASS}
          >
            No folder
          </Menu.Item>
        </BulkMenu>
        <BulkMenu icon={Users} label="Captain" disabled={busy}>
          {captains.map((captain) => (
            <Menu.Item
              key={captain.threadId}
              onClick={() => void change({ action: "captain", captainThreadId: captain.threadId })}
              className={MENU_ITEM_CLASS}
            >
              <span className="truncate">{captain.name}</span>
            </Menu.Item>
          ))}
          {captains.length > 0 && <MenuSeparator />}
          <Menu.Item
            onClick={() => void change({ action: "captain", captainThreadId: null })}
            className={MENU_ITEM_CLASS}
          >
            No Captain
          </Menu.Item>
        </BulkMenu>
        <BulkButton
          icon={Pin}
          label={allPinned ? "Unpin" : "Pin"}
          disabled={busy}
          onClick={() => void change({ action: "pin", pinned: !allPinned })}
        />
        <BulkButton
          icon={CheckCircle}
          label="Settle"
          disabled={busy}
          onClick={() => void change({ action: "settle" })}
        />
        <BulkButton
          icon={Archive}
          label="Archive"
          disabled={busy}
          onClick={() => void change({ action: "archive" })}
        />
        <BulkButton
          icon={TrashTwo}
          label="Delete"
          disabled={busy}
          onClick={() => confirm({ kind: "delete-threads", threadIds: ids })}
        />
      </div>
    </div>
  );
}

function BulkButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon icon={icon} />
    </Button>
  );
}

function BulkMenu({
  icon,
  label,
  disabled,
  children,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly disabled: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <Button variant="ghost" size="icon" aria-label={label} disabled={disabled}>
            <Icon icon={icon} />
          </Button>
        }
      />
      <MenuPopup label={label} side="top">
        {children}
      </MenuPopup>
    </Menu.Root>
  );
}
