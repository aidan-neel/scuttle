import { Menu } from "@base-ui/react/menu";
import {
  ClockCircle,
  Compass,
  Dots,
  GitPullRequest,
  HardDrive,
  ListCheck,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";

const BUTTON = "size-6 rounded-row text-fg-muted @min-[18rem]:size-7 [&_svg]:size-4";
const ACTIVE = "bg-selected text-fg hover:bg-selected";

const PAGES = [
  { to: "/issues", label: "Issues", icon: ListCheck },
  { to: "/pulls", label: "Pull requests", icon: GitPullRequest },
  { to: "/automations", label: "Automations", icon: ClockCircle },
  { to: "/skills", label: "Explore", icon: Compass },
  { to: "/drive", label: "Drive", icon: HardDrive },
] as const;

const MORE = [
  { to: "/", label: "Threads" },
  { to: "/reviews", label: "Reviews" },
  { to: "/work", label: "Work" },
  { to: "/agents", label: "Agents" },
  { to: "/settings", label: "Settings" },
] as const;

const isUnder = (pathname: string, to: string) =>
  to === "/"
    ? pathname === "/" || pathname.startsWith("/threads/")
    : pathname === to || pathname.startsWith(`${to}/`);

export function SidebarIconBar() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <nav aria-label="Pages" className="flex shrink-0 items-center @min-[18rem]:gap-0.5">
      {PAGES.map(({ to, label, icon }) => {
        const active = isUnder(pathname, to);
        return (
          <Tooltip key={to} content={label} side="top">
            <Link
              to={to}
              tabIndex={0}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={buttonClass("ghost", "icon", cn(BUTTON, active && ACTIVE))}
            >
              <Icon icon={icon} />
            </Link>
          </Tooltip>
        );
      })}
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="More"
              tooltipSide="top"
              className={cn(
                BUTTON,
                MORE.some(({ to }) => to !== "/" && isUnder(pathname, to)) && ACTIVE,
              )}
            >
              <Icon icon={Dots} strokeWidth={3} />
            </Button>
          }
        />
        <MenuPopup label="More" side="top" align="end">
          {MORE.map(({ to, label }) => (
            <Menu.LinkItem
              key={to}
              closeOnClick
              render={<Link tabIndex={0} to={to} />}
              className={MENU_ITEM_CLASS}
            >
              {label}
            </Menu.LinkItem>
          ))}
        </MenuPopup>
      </Menu.Root>
    </nav>
  );
}
