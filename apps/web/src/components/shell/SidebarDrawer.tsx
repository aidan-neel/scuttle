import { Drawer } from "@base-ui/react/drawer";
import { PanelLeftSolid as PanelLeftSolidIcon } from "@mynaui/icons-react";
import { useRouter } from "@tanstack/react-router";
import { useReducedMotion } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useEditorReturnFocus } from "@/lib/editorReturnFocus.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { SIDEBAR_DRAWER_ATTRIBUTE } from "@/lib/sidebarDrawer.ts";
import { cn } from "@/lib/utils.ts";

interface SidebarDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly container: HTMLElement;
  readonly children: ReactNode;
}

export function SidebarDrawer({ open, onOpenChange, container, children }: SidebarDrawerProps) {
  const router = useRouter();
  const still = useReducedMotion() === true || isSoftwareRenderer();
  const returnFocus = useEditorReturnFocus(open);

  useEffect(() => {
    if (!open) return;
    return router.subscribe("onBeforeNavigate", () => onOpenChange(false));
  }, [open, router, onOpenChange]);

  return (
    <Drawer.Root open={open} onOpenChange={(next) => onOpenChange(next)} swipeDirection="left">
      <Drawer.Portal container={container} keepMounted>
        <Drawer.Backdrop
          className={cn(
            "scrim-backdrop fixed inset-0 z-40 opacity-[calc(1-var(--drawer-swipe-progress))] data-ending-style:opacity-0 data-starting-style:opacity-0",
            !still && "transition-opacity duration-200 ease-out data-swiping:duration-0",
          )}
        />
        <Drawer.Viewport className="pointer-events-none fixed inset-0 z-40 flex items-stretch justify-start">
          <Drawer.Popup
            ref={returnFocus.popupRef}
            aria-label="Sidebar"
            finalFocus={returnFocus.finalFocus}
            {...{ [SIDEBAR_DRAWER_ATTRIBUTE]: "" }}
            {...(open ? {} : { role: "none" })}
            className={cn(
              "pointer-events-auto h-full w-[min(17.5rem,calc(100vw-2.5rem))] overflow-hidden overscroll-contain bg-sidebar text-fg shadow-[1px_0_0_var(--color-edge),8px_0_24px_rgb(0_0_0/28%)] outline-none [transform:translateX(var(--drawer-swipe-movement-x))] data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)]",
              !still &&
                "transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0",
            )}
          >
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function NarrowSidebarButton({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={open ? "Close sidebar" : "Open sidebar"}
      aria-expanded={open}
      tooltipSide="bottom"
      onClick={onToggle}
      className="desktop-no-drag"
    >
      <Icon icon={PanelLeftSolidIcon} />
    </Button>
  );
}
