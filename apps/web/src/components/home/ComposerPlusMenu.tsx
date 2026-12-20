import { Menu } from "@base-ui/react/menu";
import {
  Paperclip as PaperclipIcon,
  Chat as ChatIcon,
  Command as CommandIcon,
  Folder as FolderIcon,
  Minimize as MinimizeIcon,
  Plus as PlusIcon,
  Users as UsersIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import type { RefObject } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { uploadAttachmentLabel } from "@/lib/composerShortcutList.ts";
import { cn } from "@/lib/utils";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { COMPOSER_ACTION_SIZE } from "./ComposerSendControls.tsx";
import type { MentionCategory } from "./useComposerPalette.ts";
import { warmBoundFolderListing } from "./useFolderListings.ts";

const ATTACH_SHORTCUT_LABEL = uploadAttachmentLabel(IS_MAC);

interface ComposerPlusMenuProps {
  readonly editorRef: RefObject<HTMLElement | null>;
  readonly filesAvailable: boolean;
  readonly filesRoot?: string | undefined;
  readonly onUpload: () => void;
  readonly onMention: (category: MentionCategory) => void;
  readonly onCompact?: (() => void) | "busy" | undefined;
  readonly onSkills: (() => void) | undefined;
}

const CATEGORIES: ReadonlyArray<{
  readonly category: MentionCategory;
  readonly label: string;
  readonly icon: UiIcon;
}> = [
  { category: "agents", label: "Agents", icon: UsersIcon },
  { category: "threads", label: "Threads", icon: ChatIcon },
  { category: "files", label: "Files", icon: FolderIcon },
];

export function ComposerPlusMenu({
  editorRef,
  filesAvailable,
  filesRoot,
  onUpload,
  onMention,
  onCompact,
  onSkills,
}: ComposerPlusMenuProps) {
  const warmFiles = () => {
    if (filesRoot !== undefined) warmBoundFolderListing(filesRoot);
  };

  return (
    <Menu.Root modal={false}>
      <Tooltip content="Add context">
        <Menu.Trigger
          aria-label="Add context"
          onPointerEnter={warmFiles}
          onPointerDown={warmFiles}
          onFocus={warmFiles}
          className={buttonClass(
            "ghost",
            "icon",
            cn(COMPOSER_ACTION_SIZE, "data-popup-open:bg-(--wash) data-popup-open:text-fg"),
          )}
        >
          <Icon icon={PlusIcon} />
        </Menu.Trigger>
      </Tooltip>
      <Menu.Portal>
        <Menu.Positioner
          side="top"
          align="start"
          sideOffset={6}
          positionMethod="fixed"
          collisionBoundary={typeof document === "undefined" ? undefined : document.documentElement}
          disableAnchorTracking
          className="z-50 outline-none"
        >
          <Menu.Popup
            aria-label="Add context"
            finalFocus={editorRef}
            className="min-w-56 origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <Menu.Item onClick={onUpload} className={MENU_ITEM_CLASS}>
              <Icon icon={PaperclipIcon} className="text-fg-muted" />
              <span className="flex-1">Upload attachment</span>
              <span className="font-mono text-meta text-fg-faint">{ATTACH_SHORTCUT_LABEL}</span>
            </Menu.Item>
            {onSkills && (
              <Menu.Item onClick={onSkills} className={MENU_ITEM_CLASS}>
                <Icon icon={CommandIcon} className="text-fg-muted" />
                <span className="flex-1">Skills</span>
                <span className="font-mono text-meta text-fg-faint">/</span>
              </Menu.Item>
            )}
            <MenuSeparator />
            {CATEGORIES.map(({ category, label, icon }) => (
              <Menu.Item
                key={category}
                disabled={category === "files" && !filesAvailable}
                onClick={() => onMention(category)}
                className={MENU_ITEM_CLASS}
              >
                <Icon icon={icon} className="text-fg-muted" />
                {label}
              </Menu.Item>
            ))}
            {onCompact && (
              <>
                <MenuSeparator />
                <Menu.Item
                  disabled={onCompact === "busy"}
                  onClick={() => {
                    if (onCompact !== "busy") onCompact();
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <Icon icon={MinimizeIcon} className="text-fg-muted" />
                  <span className="flex-1">Compact conversation</span>
                  <span className="font-mono text-meta text-fg-faint">/compact</span>
                </Menu.Item>
              </>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
