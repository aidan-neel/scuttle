import { PanelLeftSolid as PanelLeftSolidIcon } from "@mynaui/icons-react";
import { type MotionValue, motion, motionValue, useTransform } from "motion/react";
import { createContext, type ReactNode, use } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { expandButtonOpacity, expandSlotOpen } from "@/lib/sidebarMotion.ts";
import { cn } from "@/lib/utils.ts";

interface SidebarChromeValue {
  readonly collapsed: boolean;
  readonly progress: MotionValue<number>;
  readonly onExpand: () => void;
}

const SidebarChromeContext = createContext<SidebarChromeValue>({
  collapsed: false,
  progress: motionValue(0),
  onExpand: () => {},
});

export function SidebarChromeProvider({
  collapsed,
  progress,
  onExpand,
  children,
}: SidebarChromeValue & { readonly children: ReactNode }) {
  return (
    <SidebarChromeContext value={{ collapsed, progress, onExpand }}>
      {children}
    </SidebarChromeContext>
  );
}

const OPEN_SLOT = "minmax(0, 1fr)";
const CLOSED_SLOT = "minmax(0, 0fr)";

interface ExpandSidebarButtonProps {
  readonly className?: string;
  readonly contentClassName?: string;
  readonly buttonClassName?: string;
  readonly divider?: boolean;
}

export function ExpandSidebarButton({
  className,
  contentClassName,
  buttonClassName,
  divider = false,
}: ExpandSidebarButtonProps) {
  const { collapsed, progress, onExpand } = use(SidebarChromeContext);
  const slotOpen = useTransform(progress, (p) => expandSlotOpen(false, p));
  const columns = useTransform(slotOpen, (open) => (open ? OPEN_SLOT : CLOSED_SLOT));
  const opacity = useTransform(progress, expandButtonOpacity);
  const visibility = useTransform(slotOpen, (open) => (open ? "visible" : "hidden"));

  return (
    <motion.div
      inert={!collapsed}
      style={{
        gridTemplateColumns: collapsed ? OPEN_SLOT : columns,
        opacity,
        visibility: collapsed ? "visible" : visibility,
        pointerEvents: collapsed ? "auto" : "none",
      }}
      className={cn("hidden md:grid", className)}
    >
      <div className={cn("flex w-max items-center", contentClassName)}>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Expand sidebar"
          data-sidebar-toggle="expand"
          tooltipSide="bottom"
          onClick={onExpand}
          className={cn(
            "desktop-no-drag ml-[max(0px,calc(var(--desktop-mac-canvas-inset)-0.625rem))]",
            buttonClassName,
          )}
        >
          <Icon icon={PanelLeftSolidIcon} />
        </Button>
        {divider && <span aria-hidden className="mr-0.5 ml-2 h-4 w-px bg-line" />}
      </div>
    </motion.div>
  );
}
