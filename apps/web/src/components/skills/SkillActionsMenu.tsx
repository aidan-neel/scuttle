import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  Copy as CopyIcon,
  Dots as DotsIcon,
  Folder as FolderIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";

interface SkillActionsMenuProps {
  readonly copied: boolean;
  readonly onCopyCommand: () => void;
  /** Absent in a browser, which cannot open folders. */
  readonly onOpenFolder: (() => void) | null;
  /** Absent for skills there is nothing of the user's to delete. */
  readonly removal: {
    readonly label: string;
    readonly disabled: boolean;
    readonly onSelect: () => void;
  } | null;
}

export function SkillActionsMenu({
  copied,
  onCopyCommand,
  onOpenFolder,
  removal,
}: SkillActionsMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="More skill actions"
            className="shrink-0"
          />
        }
      >
        <Icon icon={DotsIcon} />
      </Menu.Trigger>
      <MenuPopup align="end" label="Skill actions">
        <Menu.Item className={MENU_ITEM_CLASS} onClick={onCopyCommand}>
          <Icon icon={copied ? CheckIcon : CopyIcon} />
          <span>{copied ? "Copied command" : "Copy command"}</span>
        </Menu.Item>
        {onOpenFolder !== null && (
          <Menu.Item className={MENU_ITEM_CLASS} onClick={onOpenFolder}>
            <Icon icon={FolderIcon} />
            <span>Open folder</span>
          </Menu.Item>
        )}
        {removal !== null && (
          <>
            <MenuSeparator />
            <Menu.Item
              className={MENU_ITEM_DANGER_CLASS}
              disabled={removal.disabled}
              onClick={removal.onSelect}
            >
              <Icon icon={TrashIcon} />
              <span>{removal.label}</span>
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
