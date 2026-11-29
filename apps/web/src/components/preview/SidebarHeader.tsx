import { Menu } from "@base-ui/react/menu";
import {
  ChevronDown as ChevronDownIcon,
  LayoutPanelRight as LayoutPanelRightIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { Kbd } from "@/components/settings/primitives.tsx";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils";
import {
  type GitAvailability,
  isSurfaceDisabled,
  type LaunchableSurface,
  type SidebarSurface,
} from "./sidebarModel.ts";
import type { SurfaceMeta } from "./surfaces.ts";

interface SidebarHeaderProps {
  readonly surface: SidebarSurface;
  readonly surfaces: ReadonlyArray<SurfaceMeta>;
  readonly git: GitAvailability;
  readonly compactSwitcher: boolean;
  readonly onShow: (surface: SidebarSurface) => void;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}

const currentSurface = (surface: SidebarSurface): LaunchableSurface | null =>
  surface === "launcher" ? null : surface === "new-tab" ? "browser" : surface;

export function SidebarHeader({
  surface,
  surfaces,
  git,
  compactSwitcher,
  onShow,
  onClose,
  children,
}: SidebarHeaderProps) {
  const activeId = currentSurface(surface);
  const active = surfaces.find((item) => item.id === activeId) ?? null;

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-2">
      {active !== null && (
        <Menu.Root>
          <Menu.Trigger
            aria-label={`Switch surface, current: ${active.label}`}
            className={buttonClass(
              "ghost",
              "md",
              cn(
                "shrink-0 gap-1.5 text-fg data-popup-open:bg-(--wash)",
                compactSwitcher ? "px-1.5" : "px-2",
              ),
            )}
          >
            <Icon icon={active.icon} className="size-[0.9375rem]" />
            {!compactSwitcher && <span className="text-label">{active.label}</span>}
            <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-muted" />
          </Menu.Trigger>
          <MenuPopup label="Surfaces" className="min-w-52">
            {surfaces.map((item) => (
              <Menu.Item
                key={item.id}
                disabled={isSurfaceDisabled(item.id, git)}
                onClick={() => onShow(item.id)}
                className={cn(MENU_ITEM_CLASS, item.id === activeId && "text-fg")}
              >
                <Icon icon={item.icon} />
                <span className="flex-1">{item.label}</span>
                <span aria-hidden>
                  <Kbd>{item.shortcut}</Kbd>
                </span>
              </Menu.Item>
            ))}
            <MenuSeparator />
            <Menu.Item onClick={() => onShow("launcher")} className={MENU_ITEM_CLASS}>
              <Icon icon={LayoutPanelRightIcon} />
              <span className="flex-1">All surfaces</span>
            </Menu.Item>
          </MenuPopup>
        </Menu.Root>
      )}
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Close side panel"
        aria-keyshortcuts="Escape"
        title="Close side panel"
        onClick={onClose}
        className="shrink-0 max-md:size-11"
      >
        <Icon icon={XIcon} />
      </Button>
    </div>
  );
}
