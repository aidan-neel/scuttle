import type { KeyboardEvent, ReactNode } from "react";
import { SidebarResizeHandle } from "@/components/preview/SidebarResizeHandle.tsx";
import { clampSidebarWidth, type PaneWidthBounds } from "@/components/preview/sidebarModel.ts";

const KEEPS_ESCAPE =
  "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']";

interface PullDetailPaneProps {
  readonly split: boolean;
  readonly width: number;
  readonly bounds: PaneWidthBounds;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function PullDetailPane({
  split,
  width,
  bounds,
  onResize,
  onResizeEnd,
  onReset,
  onClose,
  children,
}: PullDetailPaneProps) {
  const shown = clampSidebarWidth(width, bounds);

  const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (target.closest(KEEPS_ESCAPE) !== null) return;
    event.preventDefault();
    onClose();
  };

  return (
    <aside
      aria-label="Pull request details"
      data-pull-detail=""
      onKeyDown={closeOnEscape}
      style={split ? { width: shown } : undefined}
      className={
        split
          ? "relative flex min-h-0 shrink-0 flex-col border-l border-line"
          : "flex min-h-0 min-w-0 flex-1 flex-col"
      }
    >
      {split && (
        <SidebarResizeHandle
          width={shown}
          bounds={bounds}
          label="Resize pull request details"
          onResize={onResize}
          onResizeEnd={onResizeEnd}
          onReset={onReset}
        />
      )}
      <div className="scrollbar-thin @container/pull min-h-0 min-w-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </aside>
  );
}
