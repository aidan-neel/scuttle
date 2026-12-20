import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import {
  handleDesktopDragDoubleClick,
  type useDesktopChrome,
  WindowControls,
} from "./WindowControls.tsx";

export interface TitleBarProps {
  readonly titleBarRef: Ref<HTMLElement>;
  readonly chrome: ReturnType<typeof useDesktopChrome>;
}

interface WorkspaceTabStripProps extends TitleBarProps {
  readonly navigation: ReactNode;
  readonly listRef: Ref<HTMLDivElement>;
  readonly slotRef: Ref<HTMLDivElement>;
  readonly onNewThread: () => void;
  readonly overflow?: ReactNode;
  readonly children: ReactNode;
}

export function WorkspaceTabStrip({
  listRef,
  slotRef,
  onNewThread,
  navigation,
  titleBarRef,
  chrome,
  overflow = null,
  children,
}: WorkspaceTabStripProps) {
  return (
    <header
      ref={titleBarRef}
      aria-label="Workspace title bar"
      onDoubleClick={chrome.isDesktop ? handleDesktopDragDoubleClick : undefined}
      className={cn(
        "@container/header relative flex h-[max(2.5rem,var(--desktop-mac-titlebar-height))] shrink-0 items-center bg-chrome pr-[max(0.75rem,var(--desktop-controls-inset))] pl-[max(0.75rem,var(--desktop-mac-left-inset))]",
        chrome.isDesktop && "desktop-drag",
      )}
    >
      {navigation}
      <div
        ref={listRef}
        role="tablist"
        aria-label="Open sessions"
        className="workspace-tabs scrollbar-none relative -mx-0.5 flex min-w-0 items-center gap-1 overflow-x-auto px-0.5 py-1 [--fade-end:0px] [--fade-start:0px] mask-[linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)] data-overflow-end:[--fade-end:1.5rem] data-overflow-start:[--fade-start:1.5rem]"
      >
        {children}
      </div>
      {overflow}
      <Button
        variant="ghost"
        size="icon"
        aria-label="New thread"
        onClick={onNewThread}
        className="desktop-no-drag mr-2 shrink-0 text-fg-muted hover:text-fg"
      >
        <Icon icon={PlusIcon} />
      </Button>
      <div ref={slotRef} className="desktop-no-drag ml-auto flex shrink-0 items-center gap-0.5" />
      {chrome.showWindowControls && (
        <WindowControls maximized={chrome.windowState.maximized} edge="titlebar" />
      )}
    </header>
  );
}
