import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ShieldCheck as ShieldCheckIcon,
  ShieldCrossed as ShieldCrossedIcon,
} from "@mynaui/icons-react";
import { RuntimeMode } from "@scuttle/contracts";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { RUNTIME_MODE_HINTS, RUNTIME_MODE_ICONS } from "./ApprovalModeControl.tsx";
import { COMPOSER_ACTION_SIZE } from "./ComposerSendControls.tsx";

interface ComposerApprovalsMenuProps {
  readonly mode: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
}

export function ComposerApprovalsMenu({ mode, onChange }: ComposerApprovalsMenuProps) {
  const triggerIcon = mode === "full-access" ? ShieldCrossedIcon : ShieldCheckIcon;
  const label = `Approvals: ${RUNTIME_MODE_LABELS[mode]}`;

  return (
    <Menu.Root modal={false}>
      <Tooltip content={`${label} — ${RUNTIME_MODE_HINTS[mode]}`}>
        <Menu.Trigger
          aria-label={label}
          className={buttonClass(
            "ghost",
            "icon",
            cn(COMPOSER_ACTION_SIZE, "data-popup-open:bg-(--wash) data-popup-open:text-fg"),
          )}
        >
          <Icon icon={triggerIcon} />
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
            aria-label="Approvals"
            className="min-w-60 origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            {RuntimeMode.literals.map((option) => {
              const active = option === mode;
              return (
                <Menu.Item
                  key={option}
                  onClick={() => {
                    if (!active) onChange(option);
                  }}
                  className={cn(MENU_ITEM_CLASS, "items-start py-1.5")}
                >
                  <Icon
                    icon={RUNTIME_MODE_ICONS[option]}
                    className={cn("mt-0.5 shrink-0", active ? "text-fg" : "text-fg-muted")}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("leading-snug", active ? "font-medium text-fg" : "")}>
                      {RUNTIME_MODE_LABELS[option]}
                    </span>
                    <span className="text-meta leading-snug text-fg-faint">
                      {RUNTIME_MODE_HINTS[option]}
                    </span>
                  </span>
                  {active && (
                    <Icon icon={CheckIcon} className="mt-0.5 shrink-0 text-fg-secondary" />
                  )}
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
