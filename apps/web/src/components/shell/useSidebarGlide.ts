import {
  type AnimationPlaybackControls,
  animate,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { useCallback, useRef, useState } from "react";
import { spring } from "@/lib/motion";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { sidebarFrameWidth } from "@/lib/sidebarMotion.ts";
import { focusGoesInert, focusShownSidebarToggle } from "@/lib/sidebarToggleFocus.ts";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR,
  writeSidebarWidth,
} from "@/lib/sidebarWidth.ts";

export function useSidebarGlide() {
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState(readSidebarWidth);
  const contentWidth = useMotionValue(width);
  const collapseProgress = useMotionValue(0);
  const frameWidth = useTransform(() =>
    sidebarFrameWidth(contentWidth.get(), collapseProgress.get()),
  );
  const reduced = useReducedMotion() === true;
  const software = useSoftwareRenderer();
  const still = reduced || software;
  const collapseAnimation = useRef<AnimationPlaybackControls | null>(null);

  const toggle = useCallback(
    (next: boolean) => {
      const shown = next ? "collapse" : "expand";
      const handOffFocus = focusGoesInert(shown);
      setOpen(next);
      // Motion shows the Expand sidebar button on its next frame, and a hidden button can't take focus.
      if (handOffFocus) requestAnimationFrame(() => focusShownSidebarToggle(shown));

      const target = next ? 0 : 1;
      collapseAnimation.current?.stop();
      collapseAnimation.current = null;
      if (still) collapseProgress.jump(target);
      else collapseAnimation.current = animate(collapseProgress, target, spring.sidebar);
    },
    [collapseProgress, still],
  );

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
    frameWidth,
    toggle,
    resize,
    resetWidth,
    commitWidth: () => writeSidebarWidth(contentWidth.get()),
  };
}
