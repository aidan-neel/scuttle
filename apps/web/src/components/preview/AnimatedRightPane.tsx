import {
  animate,
  motion,
  useMotionValue,
  usePresence,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { type ReactNode, useEffect } from "react";
import type { PanelLayout } from "@/components/thread/panelLayout.ts";
import { PanelCoverBar } from "@/components/thread/PanelCoverBar.tsx";
import { useThreadPanel } from "@/components/thread/panelContext.ts";
import { spring } from "@/lib/motion.ts";
import {
  rightSidebarContentOpacity,
  rightSidebarContentWidth,
  rightSidebarContentX,
  rightSidebarFrameWidth,
} from "@/lib/sidebarMotion.ts";
import { cn } from "@/lib/utils.ts";
import { SidebarResizeHandle } from "./SidebarResizeHandle.tsx";

const PLACEMENT: Record<PanelLayout, string> = {
  beside: "",
  stacked: "col-start-1 row-start-1 h-(--stacked-panel) self-start border-b border-line",
  cover: "z-30 col-start-1 row-start-1",
};

interface AnimatedRightPaneProps {
  readonly ariaLabel: string;
  readonly width: number;
  readonly fullscreen?: boolean;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly children: ReactNode;
}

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
  const [isPresent, safeToRemove] = usePresence();
  const reduceMotion = useReducedMotion() === true;
  const contentWidth = useMotionValue(width);
  const openProgress = useMotionValue(reduceMotion || fullscreen ? 1 : 0);
  const frameWidth = useTransform(() =>
    rightSidebarFrameWidth(contentWidth.get(), openProgress.get()),
  );
  const innerWidth = useTransform(contentWidth, rightSidebarContentWidth);
  const contentOpacity = useTransform(openProgress, rightSidebarContentOpacity);
  const contentX = useTransform(openProgress, rightSidebarContentX);

  useEffect(() => {
    contentWidth.set(width);
  }, [width, contentWidth]);

  useEffect(() => {
    if (isPresent) {
      if (reduceMotion || fullscreen) {
        openProgress.jump(1);
        return;
      }
      void animate(openProgress, 1, spring.sidebar);
      return;
    }
    if (reduceMotion || fullscreen) {
      openProgress.jump(0);
      safeToRemove();
      return;
    }
    let cancelled = false;
    const controls = animate(openProgress, 0, spring.sidebar);
    void controls.then(() => {
      if (!cancelled) safeToRemove();
    });
    return () => {
      cancelled = true;
    };
  }, [isPresent, reduceMotion, fullscreen, openProgress, safeToRemove]);

  if (fullscreen) {
    return (
      <aside
        aria-label={ariaLabel}
        tabIndex={beside ? undefined : -1}
        className={cn(
          "relative flex h-full min-h-0 min-w-0 flex-1 flex-col outline-none",
          !beside && "overflow-clip bg-canvas",
          PLACEMENT[layout],
        )}
      >
        <PanelCoverBar />
        {children}
      </aside>
    );
  }

  const handleResize = (next: number) => {
    contentWidth.set(next);
    onResize(next);
  };

  return (
    <motion.aside
      aria-label={ariaLabel}
      inert={!isPresent}
      tabIndex={beside ? undefined : -1}
      style={{ width: frameWidth }}
      className={cn(
        "relative h-full min-h-0 shrink-0 outline-none",
        !beside && "w-full!",
        PLACEMENT[layout],
      )}
    >
      {isPresent && beside && (
        <SidebarResizeHandle
          width={width}
          onResize={handleResize}
          onResizeEnd={onResizeEnd}
          onReset={onReset}
        />
      )}
      <div className="relative h-full w-full overflow-clip bg-canvas">
        {beside && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-px bg-line"
          />
        )}
        <motion.div
          style={{ width: innerWidth, opacity: contentOpacity, x: contentX }}
          className={cn("flex h-full min-h-0 flex-col bg-canvas", !beside && "w-full!")}
        >
          <PanelCoverBar />
          {children}
        </motion.div>
      </div>
    </motion.aside>
  );
}
