import { Menu } from "@base-ui/react/menu";
import {
  Chat as ChatIcon,
  ChevronDown as ChevronDownIcon,
  FileText as FileTextIcon,
  Frame as FrameIcon,
  Hand as HandIcon,
  MousePointer as MousePointerIcon,
  Pencil as PencilIcon,
  Square as SquareIcon,
  TypeText as TypeTextIcon,
} from "@mynaui/icons-react";
import { Fragment } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { type DesignTool, formatZoom, ZOOM_PRESETS } from "./designCanvasModel.ts";

interface ToolDefinition {
  readonly tool: DesignTool;
  readonly label: string;
  readonly shortcut: string;
  readonly icon: UiIcon;
}

const TOOL_GROUPS: ReadonlyArray<ReadonlyArray<ToolDefinition>> = [
  [
    { tool: "select", label: "Select", shortcut: "V", icon: MousePointerIcon },
    { tool: "hand", label: "Hand", shortcut: "H", icon: HandIcon },
  ],
  [
    { tool: "text", label: "Edit text", shortcut: "T", icon: TypeTextIcon },
    { tool: "frame", label: "Frame", shortcut: "F", icon: FrameIcon },
    { tool: "sticky", label: "Sticky note", shortcut: "S", icon: FileTextIcon },
    { tool: "pencil", label: "Sketch feedback", shortcut: "P", icon: PencilIcon },
    { tool: "rect", label: "Box feedback", shortcut: "R", icon: SquareIcon },
  ],
  [{ tool: "comment", label: "Comment", shortcut: "C", icon: ChatIcon }],
];

const FLOATING =
  "rounded-card border border-edge bg-menu/95 shadow-menu backdrop-blur-sm supports-[backdrop-filter]:bg-menu/85";

const TOOL_BUTTON =
  "grid size-8 cursor-pointer place-items-center rounded-control text-fg-secondary outline-none transition-[background-color,color,transform] duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg active:scale-[0.96] focus-visible:shadow-focus aria-pressed:bg-primary aria-pressed:text-on-primary aria-pressed:shadow-(--shadow-primary) [&_svg]:size-[1.0625rem]";

export function DesignToolDock({
  tool,
  onToolChange,
}: {
  readonly tool: DesignTool;
  readonly onToolChange: (tool: DesignTool) => void;
}) {
  return (
    <div
      data-canvas-control
      role="toolbar"
      aria-label="Canvas tools"
      className={cn(
        "absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 p-1",
        FLOATING,
      )}
    >
      {TOOL_GROUPS.map((group, index) => (
        <Fragment key={group[0]?.tool ?? index}>
          {index > 0 && <span aria-hidden className="mx-1 h-5 w-px bg-edge" />}
          {group.map((def) => (
            <Tooltip
              key={def.tool}
              content={
                <span className="flex items-center gap-2">
                  {def.label}
                  <kbd className="font-mono text-[0.6875rem] text-fg-muted">{def.shortcut}</kbd>
                </span>
              }
            >
              <button
                type="button"
                tabIndex={0}
                aria-label={def.label}
                aria-keyshortcuts={def.shortcut}
                aria-pressed={tool === def.tool}
                onClick={() => onToolChange(def.tool)}
                className={TOOL_BUTTON}
              >
                <Icon icon={def.icon} />
              </button>
            </Tooltip>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

export function DesignZoomMenu({
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomTo,
  onFit,
}: {
  readonly zoom: number;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onZoomTo: (zoom: number) => void;
  readonly onFit: () => void;
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        data-canvas-control
        aria-label={`Zoom ${formatZoom(zoom)}`}
        className={cn(
          "absolute right-4 bottom-4 z-20 flex h-10 @max-[34rem]/canvas:bottom-[4.25rem] cursor-pointer items-center gap-1.5 pr-2.5 pl-3.5 font-mono text-label text-fg tabular-nums outline-none transition-colors duration-(--dur-hover) hover:bg-raised focus-visible:shadow-focus data-popup-open:bg-raised",
          FLOATING,
        )}
      >
        {formatZoom(zoom)}
        <Icon icon={ChevronDownIcon} className="size-[0.9375rem] text-fg-muted" />
      </Menu.Trigger>
      <MenuPopup label="Zoom" side="top" align="end" className="min-w-44">
        <Menu.Item closeOnClick={false} onClick={onZoomIn} className={MENU_ITEM_CLASS}>
          <span className="flex-1">Zoom in</span>
          <kbd className="font-mono text-meta text-fg-faint">+</kbd>
        </Menu.Item>
        <Menu.Item closeOnClick={false} onClick={onZoomOut} className={MENU_ITEM_CLASS}>
          <span className="flex-1">Zoom out</span>
          <kbd className="font-mono text-meta text-fg-faint">−</kbd>
        </Menu.Item>
        <MenuSeparator />
        {ZOOM_PRESETS.map((preset) => (
          <Menu.Item
            key={preset}
            onClick={() => onZoomTo(preset)}
            className={cn(MENU_ITEM_CLASS, "font-mono tabular-nums")}
          >
            {formatZoom(preset)}
          </Menu.Item>
        ))}
        <MenuSeparator />
        <Menu.Item onClick={onFit} className={MENU_ITEM_CLASS}>
          <span className="flex-1">Fit to view</span>
          <kbd className="font-mono text-meta text-fg-faint">⇧1</kbd>
        </Menu.Item>
      </MenuPopup>
    </Menu.Root>
  );
}
