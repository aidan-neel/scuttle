import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import type { TabBarSurface } from "@/lib/workspaceTabs.ts";
import { ExpandSidebarButton } from "./SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";

interface WorkspaceTabStripProps {
  readonly listRef: Ref<HTMLDivElement>;
  readonly slotRef: Ref<HTMLDivElement>;
  readonly onNewThread: () => void;
  readonly surface?: TabBarSurface;
  readonly overflow?: ReactNode;
  readonly children: ReactNode;
}

export function WorkspaceTabStrip({
  listRef,
  slotRef,
  onNewThread,
  surface = "solid",
  overflow = null,
  children,
}: WorkspaceTabStripProps) {
  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      data-surface={surface}
      className={cn(
        "desktop-drag @container/header flex h-11 shrink-0 items-center gap-1.5 pr-[calc(0.75rem+var(--desktop-controls-inset))] pl-2.5",
        surface === "solid" && "bg-canvas",
      )}
    >
      <ExpandSidebarButton className="-mr-1.5 shrink-0" contentClassName="pr-1.5" divider />
      <div
        ref={listRef}
        role="tablist"
        aria-label="Open sessions"
        className="scrollbar-none relative -mx-0.5 flex min-w-0 items-center gap-1.5 overflow-x-auto px-0.5 py-1 [--fade-end:0px] [--fade-start:0px] mask-[linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)] data-overflow-end:[--fade-end:1.5rem] data-overflow-start:[--fade-start:1.5rem]"
      >
        {children}
      </div>
      {overflow}
      <Button
        variant="ghost"
        size="icon"
        aria-label="New thread"
        onClick={onNewThread}
        className="desktop-no-drag shrink-0 text-fg-muted hover:text-fg"
      >
        <Icon icon={PlusIcon} />
      </Button>
      <div ref={slotRef} className="desktop-no-drag ml-auto flex shrink-0 items-center gap-0.5" />
    </header>
  );
}
