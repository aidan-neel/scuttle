import { motion, useMotionValue, useTransform } from "motion/react";
import { type ReactNode, useLayoutEffect } from "react";
import type { PanelLayout } from "@/components/thread/panelLayout.ts";
import { PanelCoverBar } from "@/components/thread/PanelCoverBar.tsx";
import { useThreadPanel } from "@/components/thread/panelContext.ts";
import { rightSidebarContentWidth, rightSidebarFrameWidth } from "@/lib/sidebarMotion.ts";
import { cn } from "@/lib/utils.ts";
import { SidebarResizeHandle } from "./SidebarResizeHandle.tsx";
import { usePaneSlide } from "./usePaneSlide.ts";

const OPAQUE_AT = 0.4;

const PLACEMENT: Record<PanelLayout, string> = {
  beside: "",
  stacked: "col-start-1 row-start-1 h-(--stacked-panel) self-start border-b border-line",
  cover: "z-30 col-start-1 row-start-1",
};

const paneOpacity = (shown: number) => Math.min(1, shown / OPAQUE_AT);

interface AnimatedRightPaneProps {
  readonly ariaLabel: string;
  readonly width: number;
  readonly fullscreen?: boolean;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly children: ReactNode;
}

/**
 * The thread's right pane. It slides in as one rigid sheet: the frame opens over content that
 * already has its final width, so nothing inside it rewraps, and the thread narrows at its edge.
 */
export function AnimatedRightPane({
  ariaLabel,
  width,
  fullscreen = false,
  onResize,
  onResizeEnd,
  onReset,
  children,
}: AnimatedRightPaneProps) {
  const { layout } = useThreadPanel();
  const beside = layout === "beside";
  const { present, shown } = usePaneSlide(fullscreen || !beside);
  const restWidth = useMotionValue(width);
  const frameWidth = useTransform(() => rightSidebarFrameWidth(restWidth.get(), shown.get()));
  const sheetWidth = useTransform(restWidth, rightSidebarContentWidth);
  const opacity = useTransform(shown, paneOpacity);

  useLayoutEffect(() => restWidth.set(width), [restWidth, width]);

  const resize = (next: number) => {
    restWidth.set(next);
    onResize(next);
  };

  const fills = fullscreen || !beside;

  return (
    <motion.aside
      aria-label={ariaLabel}
      inert={!present}
      tabIndex={beside ? undefined : -1}
      style={{ width: frameWidth }}
      className={cn(
        "relative h-full min-h-0 shrink-0 outline-none",
        fullscreen && "min-w-0 flex-1",
        !beside && "w-full!",
        PLACEMENT[layout],
      )}
    >
      {present && !fills && (
        <SidebarResizeHandle
          width={width}
          onResize={resize}
          onResizeEnd={onResizeEnd}
          onReset={onReset}
        />
      )}
      <div className="h-full overflow-clip bg-canvas">
        <motion.div
          style={{ width: sheetWidth, opacity }}
          className={cn(
            "flex h-full min-h-0 flex-col bg-canvas",
            fills ? "w-full!" : "border-l border-line",
          )}
        >
          <PanelCoverBar />
          {children}
        </motion.div>
      </div>
    </motion.aside>
  );
}
