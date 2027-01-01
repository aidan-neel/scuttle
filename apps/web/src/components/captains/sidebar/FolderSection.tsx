import { Menu } from "@base-ui/react/menu";
import { Dots, Folder as FolderIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuPopup } from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils";
import { CaptainListRow, SectionHeader } from "../primitives/index.ts";
import { FolderMenuItems } from "./RowMenu.tsx";
import { FolderNameField } from "./FolderNameField.tsx";
import { useSidebar } from "./sidebarContext.ts";
import type { FolderItem } from "./sidebarModel.ts";
import { rowDensityClass, ThreadRow } from "./ThreadRow.tsx";
import { useThreadDrop } from "./threadDrag.ts";

export function FolderSection({ folders }: { readonly folders: ReadonlyArray<FolderItem> }) {
  const { actions } = useSidebar();
  const [creating, setCreating] = useState(false);

  return (
    <section aria-label="Folders" className="mt-2.5 first:mt-0">
      <SectionHeader
        title="Folders"
        action={{ label: "New folder", onClick: () => setCreating(true) }}
      />
      {creating && (
        <FolderNameField
          initialName=""
          onSave={(name) => void actions.createFolder(name)}
          onClose={() => setCreating(false)}
        />
      )}
      <ul>
        {folders.map((item) => (
          <FolderRow key={item.folder.id} item={item} />
        ))}
      </ul>
    </section>
  );
}

function FolderRow({ item }: { readonly item: FolderItem }) {
  const { folder, items } = item;
  const { actions, density, selection, renamingFolderId, setRenamingFolderId } = useSidebar();
  const [pendingCollapsed, setPendingCollapsed] = useState<boolean | null>(null);
  const collapsed = pendingCollapsed ?? folder.collapsed;

  const toggle = async () => {
    setPendingCollapsed(!collapsed);
    await actions.collapseFolder(folder.id, !collapsed);
    setPendingCollapsed(null);
  };

  const { over, dropProps } = useThreadDrop((dropped) => {
    const moved = dropped.filter((id) => !items.some(({ thread }) => thread.id === id));
    if (moved.length === 0) return;
    void actions
      .changeThreads(moved, { action: "folder", folderId: folder.id })
      .then((done) => done && selection.clear());
  });

  if (renamingFolderId === folder.id) {
    return (
      <li>
        <FolderNameField
          initialName={folder.name}
          onSave={(name) => void actions.renameFolder(folder.id, name)}
          onClose={() => setRenamingFolderId(null)}
        />
      </li>
    );
  }

  return (
    <li {...dropProps}>
      <div className="group/folder relative">
        <CaptainListRow
          density="sidebar"
          name={folder.name}
          aria-expanded={!collapsed}
          glyph={<Icon icon={FolderIcon} className="size-4 text-fg-muted" />}
          meta={
            <span className="group-focus-within/folder:invisible group-hover/folder:invisible group-has-data-popup-open/folder:invisible pointer-coarse:pr-6">
              {items.length}
            </span>
          }
          className={cn(rowDensityClass(density), over && "bg-(--wash-strong) text-fg")}
          data-sidebar-target={`folder:${folder.id}`}
          onClick={() => void toggle()}
        />
        <Menu.Root>
          <Menu.Trigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${folder.name} options`}
                tooltip={false}
                className="absolute top-1/2 right-0.5 -translate-y-1/2 text-fg-muted opacity-0 group-focus-within/folder:opacity-100 group-hover/folder:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100"
              >
                <Icon icon={Dots} strokeWidth={3} />
              </Button>
            }
          />
          <MenuPopup label={`${folder.name} options`} align="end" finalFocus={false}>
            <FolderMenuItems item={item} />
          </MenuPopup>
        </Menu.Root>
      </div>
      {!collapsed && items.length > 0 && (
        <ul aria-label={folder.name}>
          {items.map((child) => (
            <ThreadRow key={child.thread.id} item={child} nested />
          ))}
        </ul>
      )}
    </li>
  );
}
