import type { KeyboardEvent, PointerEvent } from "react";
import {
  dragSidebarWidth,
  keyResizeSidebarWidth,
  PREVIEW_SIDEBAR,
  type PaneWidthBounds,
} from "./sidebarModel.ts";

interface SidebarResizeHandleProps {
  readonly width: number;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly bounds?: PaneWidthBounds;
  readonly label?: string;
}

export function SidebarResizeHandle({
  width,
  onResize,
  onResizeEnd,
  onReset,
  bounds = PREVIEW_SIDEBAR,
  label = "Resize side panel",
}: SidebarResizeHandleProps) {
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startWidth = width;
    const startX = event.clientX;
    handle.setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = "";
    const move = (moveEvent: globalThis.PointerEvent) =>
      onResize(dragSidebarWidth(startWidth, startX, moveEvent.clientX, bounds));
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      delete document.documentElement.dataset.resizing;
      onResizeEnd();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = keyResizeSidebarWidth(width, event.key, bounds);
    if (next === null) return;
    event.preventDefault();
    onResize(next);
    onResizeEnd();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      tabIndex={0}
      onPointerDown={startDrag}
      onKeyDown={nudge}
      onDoubleClick={onReset}
      className="group/handle absolute inset-y-0 left-0 z-20 flex w-2 -translate-x-1/2 cursor-col-resize justify-center outline-none"
    >
      <span className="h-full w-px bg-transparent transition-colors duration-150 ease-out group-hover/handle:bg-edge-strong group-focus-visible/handle:w-0.5 group-focus-visible/handle:bg-primary/60 group-active/handle:bg-fg-muted" />
    </div>
  );
}
