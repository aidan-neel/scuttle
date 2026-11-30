import {
  Check as CheckIcon,
  ClockCircle as ClockCircleIcon,
  GitCommit as GitCommitIcon,
  GitMerge as GitMergeIcon,
  GitPullRequest as GitPullRequestIcon,
  Globe as GlobeIcon,
  Monitor as MonitorIcon,
  PanelRight as PanelRightIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { ReactNode, RefObject } from "react";
import { Kbd } from "@/components/settings/primitives.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { type CheckState, checkStateText, type Door, type DoorId } from "./panelDoors.ts";

const DOOR_ICON: Record<DoorId, UiIcon> = {
  changes: GitCommitIcon,
  requests: GitPullRequestIcon,
  browser: GlobeIcon,
  design: MonitorIcon,
};

const CHECK_STYLE: Record<CheckState["kind"], { readonly icon: UiIcon; readonly tone: string }> = {
  failing: { icon: XIcon, tone: "text-danger" },
  running: { icon: ClockCircleIcon, tone: "text-warning" },
  passing: { icon: CheckIcon, tone: "text-success" },
  merged: { icon: GitMergeIcon, tone: "text-fg-muted" },
  closed: { icon: XIcon, tone: "text-fg-muted" },
};

const PRESSABLE = "hover:bg-selected aria-pressed:bg-selected aria-pressed:text-fg";
const TOUCH_HEIGHT = "@max-[42rem]/header:after:absolute @max-[42rem]/header:after:-inset-y-2";

function CheckSummary({ state }: { readonly state: CheckState }) {
  const { icon, tone } = CHECK_STYLE[state.kind];
  return (
    <span className={cn("flex items-center gap-1.5 font-medium", tone)}>
      <span className="@max-[42rem]/header:hidden">{checkStateText(state)}</span>
      <Icon icon={icon} className="hidden size-[0.8125rem] @max-[42rem]/header:block" />
      {"count" in state && <span className="hidden @max-[42rem]/header:block">{state.count}</span>}
    </span>
  );
}

function PanelDoor({ door, onOpen }: { readonly door: Door; readonly onOpen: () => void }) {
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
      tooltipSide="bottom"
      tooltip={
        <span className="flex items-center gap-2">
          {door.tooltip}
          {door.shortcut !== null && <Kbd>{door.shortcut}</Kbd>}
        </span>
      }
      onClick={onOpen}
      className={cn(
        "gap-[0.4375rem] tabular-nums data-disabled:pointer-events-auto data-disabled:hover:bg-transparent @max-[42rem]/header:gap-1.5 @max-[42rem]/header:px-2",
        PRESSABLE,
        TOUCH_HEIGHT,
        "@max-[42rem]/header:after:inset-x-0",
      )}
    >
      <Icon icon={DOOR_ICON[door.id]} />
      <span className="@max-[42rem]/header:hidden">{door.label}</span>
      {door.count !== null && <span className="text-fg-muted">{door.count}</span>}
      {door.checks !== null && <CheckSummary state={door.checks} />}
    </Button>
  );
}

interface PanelDoorsProps {
  readonly doors: ReadonlyArray<Door>;
  readonly paneOpen: boolean;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly onOpen: (door: DoorId) => void;
  readonly onToggle: () => void;
  readonly menu: ReactNode;
}

export function PanelDoors({
  doors,
  paneOpen,
  toggleRef,
  onOpen,
  onToggle,
  menu,
}: PanelDoorsProps) {
  return (
    <>
      <div role="group" aria-label="Side panels" className="flex items-center gap-0.5">
        {doors.map((door) => (
          <PanelDoor key={door.id} door={door} onOpen={() => onOpen(door.id)} />
        ))}
      </div>
      {menu}
      <Button
        ref={toggleRef}
        variant="ghost"
        size="icon"
        aria-pressed={paneOpen}
        aria-label={paneOpen ? "Hide side panel" : "Show side panel"}
        aria-keyshortcuts={paneOpen ? "Escape" : undefined}
        tooltipSide="bottom"
        onClick={onToggle}
        className={cn(
          "[&_svg]:size-4 @max-[42rem]/header:ml-0.5 @max-[42rem]/header:after:-right-3 @max-[42rem]/header:after:-left-1",
          PRESSABLE,
          TOUCH_HEIGHT,
        )}
      >
        <Icon icon={PanelRightIcon} />
      </Button>
    </>
  );
}
