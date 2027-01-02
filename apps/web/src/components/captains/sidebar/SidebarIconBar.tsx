import { ClockCircle, HardDrive, ListCheck, Puzzle } from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";

export const FOOTER_BUTTON_SIZE = "size-6 @min-[14rem]:size-7";

export const footerLinkClass = (active: boolean) =>
  buttonClass(
    "ghost",
    "icon",
    cn(
      FOOTER_BUTTON_SIZE,
      "rounded-row text-fg-muted [&_svg]:size-4",
      active && "bg-selected text-fg hover:bg-selected",
    ),
  );

const PAGES = [
  { to: "/issues", label: "Issues", icon: ListCheck },
  { to: "/automations", label: "Automations", icon: ClockCircle },
  { to: "/skills", label: "Skills", icon: Puzzle },
  { to: "/drive", label: "Drive", icon: HardDrive },
] as const;

const isUnder = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

export function SidebarIconBar() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <nav aria-label="Pages" className="flex shrink-0 items-center @min-[18rem]:gap-1">
      {PAGES.map(({ to, label, icon }) => {
        const active = isUnder(pathname, to);
        return (
          <Tooltip key={to} content={label} side="top">
            <Link
              to={to}
              tabIndex={0}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={footerLinkClass(active)}
            >
              <Icon icon={icon} />
            </Link>
          </Tooltip>
        );
      })}
    </nav>
  );
}
