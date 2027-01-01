import { ContextMenu } from "@base-ui/react/context-menu";
import {
  Archive,
  CheckCircle,
  CheckSquare,
  Cog,
  Folder as FolderIcon,
  Pencil,
  Pin,
  TrashTwo,
  Undo,
  UserMinus,
  UserPlus,
  Users,
  UsersGroup,
} from "@mynaui/icons-react";
import { type ReactNode, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuSubmenu,
} from "@/components/ui/Menu.tsx";
import { RemoteMenuItems } from "./RemoteThreadRow.tsx";
import { useSidebar } from "./sidebarContext.ts";
import {
  type CaptainItem,
  type FolderItem,
  type RemoteItem,
  remoteKey,
  type SidebarModel,
  type ThreadItem,
} from "./sidebarModel.ts";

type MenuTarget =
  | { readonly kind: "thread"; readonly item: ThreadItem }
  | { readonly kind: "remote"; readonly item: RemoteItem }
  | { readonly kind: "captain"; readonly captain: CaptainItem }
  | { readonly kind: "folder"; readonly item: FolderItem };

const allItems = (model: SidebarModel): ReadonlyArray<ThreadItem> => [
  ...model.captains.flatMap(({ crew }) => crew),
  ...model.pinned,
  ...model.folders.flatMap(({ items }) => items),
  ...model.groups.flatMap(({ items }) => items),
  ...model.settled,
];

const targetAt = (element: EventTarget | null, model: SidebarModel): MenuTarget | null => {
  const row = element instanceof Element ? element.closest("[data-sidebar-target]") : null;
  const [kind, ...rest] = (row?.getAttribute("data-sidebar-target") ?? "").split(":");
  const id = rest.join(":");

  if (kind === "captain") {
    const captain = model.captains.find(({ threadId }) => threadId === id);
    return captain === undefined ? null : { kind, captain };
  }
  if (kind === "folder") {
    const item = model.folders.find(({ folder }) => folder.id === id);
    return item === undefined ? null : { kind, item };
  }
  if (kind === "thread") {
    const item = allItems(model).find(({ thread }) => thread.id === id);
    return item === undefined ? null : { kind, item };
  }
  if (kind === "remote") {
    const item = [...model.pinnedRemote, ...model.groups.flatMap(({ remote }) => remote)].find(
      ({ row: candidate }) => remoteKey(candidate) === id,
    );
    return item === undefined ? null : { kind, item };
  }
  return null;
};

/** One context menu for every row under it. */
export function RowMenu({
  onClosed,
  model,
  className,
  children,
}: {
  readonly onClosed: () => void;
  readonly model: SidebarModel;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [target, setTarget] = useState<MenuTarget | null>(null);
  const pressed = useRef<MenuTarget | null>(null);
  const track = (event: { readonly target: EventTarget | null }) => {
    pressed.current = targetAt(event.target, model);
  };

  return (
    <ContextMenu.Root
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
      onOpenChange={(open, details) => {
        if (!open) return;
        const next = targetAt(details.event.target, model) ?? pressed.current;
        if (next === null) details.cancel();
        else setTarget(next);
      }}
    >
      <ContextMenu.Trigger
        render={<nav aria-label="Workspace" />}
        onContextMenu={track}
        onTouchStart={track}
        className={className}
      >
        {children}
      </ContextMenu.Trigger>
      {target !== null && (
        <ContextMenuPopup label="Options">
          {target.kind === "thread" && <ThreadMenuItems item={target.item} />}
          {target.kind === "remote" && <RemoteMenuItems item={target.item} />}
          {target.kind === "captain" && <CaptainMenuItems captain={target.captain} />}
          {target.kind === "folder" && <FolderMenuItems item={target.item} />}
        </ContextMenuPopup>
      )}
    </ContextMenu.Root>
  );
}

function ThreadMenuItems({ item }: { readonly item: ThreadItem }) {
  const { actions, captains, folders, selection, confirm, rowExtras, settle } = useSidebar();
  const { thread } = item;
  const workers = rowExtras?.workerCount(thread) ?? 0;
  const ids = [thread.id];
  const pinned = thread.pinned === true || thread.pinnedAt !== undefined;
  const settled = thread.settledAt !== undefined;

  return (
    <>
      <ContextMenuItem onClick={() => selection.toggle(thread.id)}>
        <Icon icon={CheckSquare} />
        {selection.ids.has(thread.id) ? "Deselect" : "Select"}
      </ContextMenuItem>
      {rowExtras !== undefined && workers > 0 && (
        <ContextMenuItem onClick={() => rowExtras.onOpenWorkers(thread)}>
          <Icon icon={UsersGroup} />
          <span className="flex-1">Workers</span>
          <span className="pl-4 text-fg-muted tabular-nums">{workers}</span>
        </ContextMenuItem>
      )}
      {rowExtras !== undefined && (
        <ContextMenuItem onClick={() => rowExtras.onRename(thread)}>
          <Icon icon={Pencil} />
          Rename thread
        </ContextMenuItem>
      )}
      <ContextMenuItem
        onClick={() => void actions.changeThreads(ids, { action: "pin", pinned: !pinned })}
      >
        <Icon icon={Pin} />
        {pinned ? "Unpin" : "Pin"}
      </ContextMenuItem>
      {folders.length > 0 && (
        <ContextMenuSubmenu
          label="Folder"
          trigger={
            <>
              <Icon icon={FolderIcon} />
              Folder
            </>
          }
        >
          {folders.map((folder) => (
            <ContextMenuItem
              key={folder.id}
              disabled={folder.id === thread.folderId}
              onClick={() =>
                void actions.changeThreads(ids, { action: "folder", folderId: folder.id })
              }
            >
              <span className="truncate">{folder.name}</span>
            </ContextMenuItem>
          ))}
          {thread.folderId !== undefined && (
            <ContextMenuItem
              onClick={() => void actions.changeThreads(ids, { action: "folder", folderId: null })}
            >
              No folder
            </ContextMenuItem>
          )}
        </ContextMenuSubmenu>
      )}
      {captains.length > 0 && (
        <ContextMenuSubmenu
          label="Captain"
          trigger={
            <>
              <Icon icon={Users} />
              Captain
            </>
          }
        >
          {captains.map((captain) => (
            <ContextMenuItem
              key={captain.threadId}
              disabled={captain.threadId === thread.captainThreadId}
              onClick={() =>
                void actions.changeThreads(ids, {
                  action: "captain",
                  captainThreadId: captain.threadId,
                })
              }
            >
              <span className="truncate">{captain.name}</span>
            </ContextMenuItem>
          ))}
          {thread.captainThreadId !== undefined && (
            <ContextMenuItem
              onClick={() =>
                void actions.changeThreads(ids, { action: "captain", captainThreadId: null })
              }
            >
              No Captain
            </ContextMenuItem>
          )}
        </ContextMenuSubmenu>
      )}
      {thread.captainThreadId === undefined && !settled && (
        <ContextMenuItem onClick={() => void actions.promote(thread)}>
          <Icon icon={UserPlus} />
          Make Captain
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      {settled ? (
        <ContextMenuItem onClick={() => void actions.reopenThread(thread.id)}>
          <Icon icon={Undo} />
          Reopen
        </ContextMenuItem>
      ) : (
        <ContextMenuItem onClick={() => settle(thread)}>
          <Icon icon={CheckCircle} />
          Settle
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => void actions.changeThreads(ids, { action: "archive" })}>
        <Icon icon={Archive} />
        Archive
      </ContextMenuItem>
      <ContextMenuItem danger onClick={() => confirm({ kind: "delete-threads", threadIds: ids })}>
        <Icon icon={TrashTwo} />
        Delete
      </ContextMenuItem>
    </>
  );
}

export function CaptainMenuItems({ captain }: { readonly captain: CaptainItem }) {
  const { confirm, onOpenCaptainSettings } = useSidebar();

  return (
    <>
      {onOpenCaptainSettings !== undefined && (
        <ContextMenuItem onClick={() => onOpenCaptainSettings(captain.threadId)}>
          <Icon icon={Cog} />
          Captain settings
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => confirm({ kind: "demote", captain })}>
        <Icon icon={UserMinus} />
        Make regular thread
      </ContextMenuItem>
    </>
  );
}

export function FolderMenuItems({ item }: { readonly item: FolderItem }) {
  const { actions, confirm, setRenamingFolderId } = useSidebar();
  const { folder, items } = item;

  return (
    <>
      <ContextMenuItem onClick={() => setRenamingFolderId(folder.id)}>
        <Icon icon={Pencil} />
        Rename
      </ContextMenuItem>
      <ContextMenuItem
        danger
        onClick={() =>
          items.length === 0
            ? void actions.deleteFolder(folder.id)
            : confirm({ kind: "delete-folder", folder, count: items.length })
        }
      >
        <Icon icon={TrashTwo} />
        Delete
      </ContextMenuItem>
    </>
  );
}
