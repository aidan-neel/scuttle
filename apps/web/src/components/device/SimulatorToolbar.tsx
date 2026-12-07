import {
  ArrowUpRight as FloatIcon,
  Camera as CameraIcon,
  Home as HomeIcon,
  Lock as LockIcon,
  PanelRight as DockIcon,
  Power as PowerIcon,
  Redo as RotateIcon,
  Wrench as WrenchIcon,
} from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

interface ToolbarAction {
  readonly label: string;
  readonly icon: UiIcon;
  readonly onClick: () => void;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly danger?: boolean;
}

interface SimulatorToolbarProps {
  readonly mode: "docked" | "floating";
  readonly live: boolean;
  readonly toolsOpen: boolean;
  readonly capturing: boolean;
  readonly onHome: () => void;
  readonly onLock: () => void;
  readonly onRotate: () => void;
  readonly onScreenshot: () => void;
  readonly onToggleTools: () => void;
  readonly onFloatOrDock: () => void;
  readonly onPowerOff: () => void;
  readonly className?: string;
}

function ToolbarButton({ action }: { readonly action: ToolbarAction }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={action.label}
      aria-pressed={action.pressed}
      tooltipSide="left"
      disabled={action.disabled}
      onClick={action.onClick}
      className={cn(
        "aria-pressed:bg-selected aria-pressed:text-fg",
        action.danger === true && "hover:text-danger",
      )}
    >
      <Icon icon={action.icon} />
    </Button>
  );
}

export function SimulatorToolbar(props: SimulatorToolbarProps) {
  const { mode, live } = props;
  const groups: ReadonlyArray<ReadonlyArray<ToolbarAction>> = [
    [
      { label: "Home", icon: HomeIcon, onClick: props.onHome, disabled: !live },
      { label: "Lock", icon: LockIcon, onClick: props.onLock, disabled: !live },
      { label: "Rotate", icon: RotateIcon, onClick: props.onRotate, disabled: !live },
      {
        label: "Screenshot",
        icon: CameraIcon,
        onClick: props.onScreenshot,
        disabled: props.capturing,
      },
    ],
    [
      {
        label: "Tools",
        icon: WrenchIcon,
        onClick: props.onToggleTools,
        pressed: props.toolsOpen,
      },
      mode === "docked"
        ? { label: "Float over chat", icon: FloatIcon, onClick: props.onFloatOrDock }
        : { label: "Dock to panel", icon: DockIcon, onClick: props.onFloatOrDock },
    ],
    [{ label: "Power off", icon: PowerIcon, onClick: props.onPowerOff, danger: true }],
  ];

  return (
    <div
      role="toolbar"
      aria-label="Simulator controls"
      aria-orientation="vertical"
      className={cn(
        "flex shrink-0 flex-col items-center gap-0.5 rounded-full bg-panel p-1 shadow-raised",
        props.className,
      )}
    >
      {groups.map((group, index) => (
        <div key={group[0]?.label} className="flex flex-col items-center gap-0.5">
          {index > 0 && <span aria-hidden className="my-1 h-px w-5 bg-line" />}
          {group.map((action) => (
            <ToolbarButton key={action.label} action={action} />
          ))}
        </div>
      ))}
    </div>
  );
}
