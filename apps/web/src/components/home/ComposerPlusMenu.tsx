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
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { uploadAttachmentLabel } from "@/lib/composerShortcutList.ts";
import { cn } from "@/lib/utils";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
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
  readonly uploading?: boolean;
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
  uploading = false,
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
            cn(COMPOSER_ICON_CONTROL, "data-popup-open:bg-(--wash) data-popup-open:text-fg"),
          )}
        >
          <span className="grid place-items-center *:[grid-area:1/1]">
            <Icon
              icon={PlusIcon}
              className={cn("transition-opacity duration-150", uploading && "opacity-0 delay-300")}
            />
            {uploading && (
              <DotSpinner
                variant="loading"
                label=""
                className="opacity-100 transition-opacity delay-300 duration-150 starting:opacity-0"
              />
            )}
          </span>
        </Menu.Trigger>
      </Tooltip>
      <MenuPopup
        label="Add context"
        side="top"
        finalFocus={editorRef}
        disableAnchorTracking
        className="min-w-60"
      >
        <Menu.Item onClick={onUpload} className={MENU_ITEM_CLASS}>
          <Icon icon={PaperclipIcon} className="text-fg-muted" />
          <span className="flex-1">Upload attachment</span>
          <span className="text-meta text-fg-faint">{ATTACH_SHORTCUT_LABEL}</span>
        </Menu.Item>
        {onSkills && (
          <Menu.Item onClick={onSkills} className={MENU_ITEM_CLASS}>
            <Icon icon={CommandIcon} className="text-fg-muted" />
            <span className="flex-1">Skills</span>
            <span className="text-meta text-fg-faint">/</span>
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
              <span className="text-meta text-fg-faint">/compact</span>
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
