import {
  ClockCircle as ClockCircleIcon,
  Cog as CogIcon,
  Puzzle as PuzzleIcon,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { SidebarAccount } from "@/components/account/SidebarAccount.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { SidebarUpdateBadge } from "./SidebarUpdateBadge.tsx";

const ICON_STROKE = 1.7;

const footerLinkClass = (active: boolean) =>
  cn(
    "grid size-[1.875rem] shrink-0 place-items-center rounded-row outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
    active ? "bg-fg/9 text-fg" : "text-fg-muted hover:bg-fg/4 hover:text-fg",
  );

interface SidebarFooterProps {
  readonly isSettings: boolean;
  readonly onPrefetchSettings: () => void;
}

export function SidebarFooter({ isSettings, onPrefetchSettings }: SidebarFooterProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isAutomations = pathname === "/automations";
  const isSkills = pathname === "/skills";

  return (
    <SidebarAccount
      actions={
        <>
          <Tooltip content="Automations">
            <Link
              to="/automations"
              aria-label="Automations"
              aria-current={isAutomations ? "page" : undefined}
              tabIndex={0}
              className={footerLinkClass(isAutomations)}
            >
              <Icon icon={ClockCircleIcon} strokeWidth={ICON_STROKE} className="size-4.5" />
            </Link>
          </Tooltip>
          <Tooltip content="Skills">
            <Link
              to="/skills"
              aria-label="Skills"
              aria-current={isSkills ? "page" : undefined}
              tabIndex={0}
              className={footerLinkClass(isSkills)}
            >
              <Icon icon={PuzzleIcon} strokeWidth={ICON_STROKE} className="size-4.5" />
            </Link>
          </Tooltip>
          <Tooltip content="Settings">
            <Link
              to="/settings/$section"
              params={{ section: "general" }}
              aria-label="Settings"
              aria-current={isSettings ? "page" : undefined}
              tabIndex={0}
              onMouseEnter={onPrefetchSettings}
              onFocus={onPrefetchSettings}
              className={footerLinkClass(isSettings)}
            >
              <Icon icon={CogIcon} strokeWidth={ICON_STROKE} className="size-4.5" />
            </Link>
          </Tooltip>
          <SidebarUpdateBadge />
        </>
      }
    />
  );
}
