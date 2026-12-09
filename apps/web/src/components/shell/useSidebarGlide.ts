import {
  type AnimationPlaybackControls,
  animate,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { useRef, useState } from "react";
import { spring } from "@/lib/motion";
import { sidebarCanvasShift } from "@/lib/sidebarMotion.ts";
import { focusGoesInert, focusShownSidebarToggle } from "@/lib/sidebarToggleFocus.ts";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR,
  writeSidebarWidth,
} from "@/lib/sidebarWidth.ts";

/**
 * The desktop rail's open state, width and collapse motion. A toggle commits the rail's final
 * width in one layout pass; the canvas then glides from where the rail edge was drawn on transform
 * alone, so the routes beside the rail never lay out again frame by frame.
 */
export function useSidebarGlide() {
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState(readSidebarWidth);
  const contentWidth = useMotionValue(width);
  const collapseProgress = useMotionValue(0);
  const canvasTransform = useTransform(() =>
    sidebarCanvasShift(contentWidth.get(), collapseProgress.get(), !open),
  );
  const canvasWillChange = useTransform(canvasTransform, (shift) =>
    shift === "none" ? "auto" : "transform",
  );
  const reduceMotion = useReducedMotion() === true;
  const collapseAnimation = useRef<AnimationPlaybackControls | null>(null);

  const toggle = (next: boolean) => {
    const shown = next ? "collapse" : "expand";
    const handOffFocus = focusGoesInert(shown);
    setOpen(next);
    // Motion shows the Expand sidebar button on its next frame, and a hidden button can't take focus.
    if (handOffFocus) requestAnimationFrame(() => focusShownSidebarToggle(shown));

    const target = next ? 0 : 1;
    collapseAnimation.current?.stop();
    collapseAnimation.current = null;
    if (reduceMotion) collapseProgress.jump(target);
    else collapseAnimation.current = animate(collapseProgress, target, spring.sidebar);
  };

  const resize = (next: number) => {
    const clamped = clampSidebarWidth(next);
    setWidth(clamped);
    contentWidth.set(clamped);
  };

  const resetWidth = () => {
    resize(SIDEBAR.initial);
    writeSidebarWidth(SIDEBAR.initial);
  };

  return {
    open,
    width,
    contentWidth,
    collapseProgress,
    canvasStyle: { transform: canvasTransform, willChange: canvasWillChange },
    toggle,
    resize,
    resetWidth,
    commitWidth: () => writeSidebarWidth(contentWidth.get()),
  };
}
