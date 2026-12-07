import {
  GitCommit as GitCommitIcon,
  GitPullRequest as GitPullRequestIcon,
  Globe as GlobeIcon,
  Mobile as MobileIcon,
  Monitor as MonitorIcon,
  PanelRight as PanelRightIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import type { ReactNode, RefObject } from "react";
import { Kbd } from "@/components/settings/primitives.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import type { Door, DoorBadge, DoorId, DoorTone } from "./panelDoors.ts";

const DOOR_ICON: Record<DoorId, UiIcon> = {
  browser: GlobeIcon,
  changes: GitCommitIcon,
  requests: GitPullRequestIcon,
  console: TerminalIcon,
  simulator: MobileIcon,
  design: MonitorIcon,
};

const DOT_TONE: Record<DoorTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  muted: "bg-fg-faint",
};

const PRESSABLE = "hover:bg-selected aria-pressed:bg-selected aria-pressed:text-fg";

function RailBadge({ badge }: { readonly badge: DoorBadge }) {
  if (badge.kind === "dot") {
    return (
      <span
        aria-hidden
        className={cn(
          "absolute top-0 -right-0.5 size-1.5 rounded-full ring-2 ring-canvas",
          DOT_TONE[badge.tone],
        )}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-1.5 left-[calc(100%-0.375rem)] min-w-4 rounded-full px-1 text-center text-[0.625rem] leading-4 font-medium tabular-nums ring-2 ring-canvas",
        badge.tone === "danger" ? "bg-danger text-on-primary" : "bg-(--wash-strong) text-fg",
      )}
    >
      {badge.value > 99 ? "99+" : badge.value}
    </span>
  );
}

function RailItem({ door, onOpen }: { readonly door: Door; readonly onOpen: () => void }) {
  return (
    <Button
      variant="ghost"
      size="md"
      morphWidth={false}
      aria-label={door.name}
      aria-pressed={door.pressed}
      aria-keyshortcuts={door.shortcut ?? undefined}
      disabled={door.disabled}
      focusableWhenDisabled
      tooltipSide="left"
      tooltip={
        <span className="flex items-center gap-2">
          {door.tooltip}
          {door.shortcut !== null && <Kbd>{door.shortcut}</Kbd>}
        </span>
      }
      onClick={onOpen}
      className={cn(
        "h-auto w-full flex-col gap-1.5 rounded-control px-0.5 py-2 text-[0.6875rem] leading-none data-disabled:pointer-events-auto data-disabled:hover:bg-transparent",
        PRESSABLE,
      )}
    >
      <span className="relative">
        <Icon icon={DOOR_ICON[door.id]} className="size-[1.0625rem]" />
        {door.badge !== null && <RailBadge badge={door.badge} />}
      </span>
      <span className="max-w-full truncate tabular-nums">{door.label}</span>
    </Button>
  );
}

interface WorkspaceRailProps {
  readonly doors: ReadonlyArray<Door>;
  readonly onOpen: (door: DoorId) => void;
  readonly onClose: () => void;
}

export function WorkspaceRail({ doors, onOpen, onClose }: WorkspaceRailProps) {
  return (
    <nav
      aria-label="Workspace"
      className="flex w-18 shrink-0 flex-col items-stretch gap-1 border-l border-line bg-sidebar px-1 py-2"
    >
      {doors.map((door) => (
        <RailItem key={door.id} door={door} onOpen={() => onOpen(door.id)} />
      ))}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Hide workspace"
        aria-keyshortcuts="Escape"
        tooltipSide="left"
        tooltip={
          <span className="flex items-center gap-2">
            Hide workspace
            <Kbd>Esc</Kbd>
          </span>
        }
        onClick={onClose}
        className="mt-auto self-center"
      >
        <Icon icon={PanelRightIcon} />
      </Button>
    </nav>
  );
}

interface PanelToggleProps {
  readonly paneOpen: boolean;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly onToggle: () => void;
  readonly menu: ReactNode;
}

export function PanelToggle({ paneOpen, toggleRef, onToggle, menu }: PanelToggleProps) {
  return (
    <>
      {menu}
      <Button
        ref={toggleRef}
        variant="ghost"
        size="icon"
        aria-pressed={paneOpen}
        aria-label={paneOpen ? "Hide workspace" : "Show workspace"}
        aria-keyshortcuts={paneOpen ? "Escape" : undefined}
        tooltipSide="bottom"
        onClick={onToggle}
        className={cn(
          "[&_svg]:size-4 @max-[42rem]/header:ml-0.5 @max-[42rem]/header:after:absolute @max-[42rem]/header:after:-inset-y-2 @max-[42rem]/header:after:-right-3 @max-[42rem]/header:after:-left-1",
          PRESSABLE,
        )}
      >
        <Icon icon={PanelRightIcon} />
      </Button>
    </>
  );
}
