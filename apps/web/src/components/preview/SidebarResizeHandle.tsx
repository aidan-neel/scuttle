import type { KeyboardEvent, PointerEvent } from "react";
import { dragSidebarWidth, keyResizeSidebarWidth, PREVIEW_SIDEBAR } from "./sidebarModel.ts";

interface SidebarResizeHandleProps {
  readonly width: number;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
}

export function SidebarResizeHandle({
  width,
  onResize,
  onResizeEnd,
  onReset,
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
      onResize(dragSidebarWidth(startWidth, startX, moveEvent.clientX));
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
    const next = keyResizeSidebarWidth(width, event.key);
    if (next === null) return;
    event.preventDefault();
    onResize(next);
    onResizeEnd();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize side panel"
      aria-valuenow={width}
      aria-valuemin={PREVIEW_SIDEBAR.min}
      aria-valuemax={PREVIEW_SIDEBAR.max}
      tabIndex={0}
      onPointerDown={startDrag}
      onKeyDown={nudge}
      onDoubleClick={onReset}
      className="group/handle absolute inset-y-0 left-0 z-20 flex w-2 -translate-x-1/2 cursor-col-resize justify-center outline-none @max-[45rem]/thread:hidden"
    >
      <span className="h-full w-px bg-transparent transition-colors duration-150 ease-out group-hover/handle:bg-edge-strong group-focus-visible/handle:w-0.5 group-focus-visible/handle:bg-primary/60 group-active/handle:bg-fg-muted" />
    </div>
  );
}
