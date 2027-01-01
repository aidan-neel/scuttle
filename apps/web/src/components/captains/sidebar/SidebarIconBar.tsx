import { Menu } from "@base-ui/react/menu";
import {
  Chat,
  ClockCircle,
  Compass,
  Dots,
  GitPullRequest,
  HardDrive,
  ListCheck,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";

const BUTTON = "size-[1.875rem] rounded-row text-fg-muted";
const ACTIVE = "bg-selected text-fg hover:bg-selected";

const PAGES = [
  { to: "/", label: "Threads", icon: Chat },
  { to: "/issues", label: "Issues", icon: ListCheck },
  { to: "/pulls", label: "Pull requests", icon: GitPullRequest },
  { to: "/automations", label: "Automations", icon: ClockCircle },
] as const;

const MORE = [
  { to: "/reviews", label: "Reviews" },
  { to: "/work", label: "Work" },
  { to: "/agents", label: "Agents" },
  { to: "/skills", label: "Skills" },
  { to: "/settings", label: "Settings" },
] as const;

const isUnder = (pathname: string, to: string) =>
  to === "/"
    ? pathname === "/" || pathname.startsWith("/threads/")
    : pathname === to || pathname.startsWith(`${to}/`);

export function SidebarIconBar({
  onOpenExplore,
  onOpenDrive,
}: {
  readonly onOpenExplore?: (() => void) | undefined;
  readonly onOpenDrive?: (() => void) | undefined;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <nav aria-label="Pages" className="flex h-12 shrink-0 items-center justify-between px-0.5">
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
      <ActionButton label="Explore" icon={Compass} onClick={onOpenExplore} />
      <ActionButton label="Drive" icon={HardDrive} onClick={onOpenDrive} />
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="More"
              tooltipSide="top"
              className={cn(BUTTON, MORE.some(({ to }) => isUnder(pathname, to)) && ACTIVE)}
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

function ActionButton({
  label,
  icon,
  onClick,
}: {
  readonly label: string;
  readonly icon: UiIcon;
  readonly onClick: (() => void) | undefined;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      tooltipSide="top"
      disabled={onClick === undefined}
      onClick={onClick}
      className={BUTTON}
    >
      <Icon icon={icon} />
    </Button>
  );
}
