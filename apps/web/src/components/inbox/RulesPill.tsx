import { Popover } from "@base-ui/react/popover";
import { Shield as ShieldIcon } from "@mynaui/icons-react";
import type { HandledApprovals } from "@scuttle/contracts";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { cn } from "@/lib/utils.ts";

/** What auto mode answered by itself, so silence reads as handled rather than missed. */
export function RulesPill({ handled }: { readonly handled: HandledApprovals }) {
  if (handled.count === 0) return null;
  const label = `${handled.count} handled by rules`;
  if (handled.rules.length === 0) {
    return <span className="px-2 text-label text-fg-muted tabular-nums">{label}</span>;
  }

  return (
    <Popover.Root>
      <Popover.Trigger
        tabIndex={0}
        className={buttonClass("ghost", "md", "text-fg-muted tabular-nums")}
      >
        <Icon icon={ShieldIcon} />
        {label}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={6} className="z-50 outline-none">
          <Popover.Popup className={cn(POPUP_SURFACE_CLASS, "w-72 max-w-[calc(100vw-2rem)] p-3")}>
            <Popover.Title className="sr-only">Handled by rules</Popover.Title>
            <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
              {handled.rules.map((rule) => (
                <li key={rule.label} className="flex items-baseline gap-4 text-label">
                  <span className="min-w-0 flex-1 break-words text-fg-secondary">{rule.label}</span>
                  <span className="shrink-0 text-fg-muted tabular-nums">{rule.count}</span>
                </li>
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
