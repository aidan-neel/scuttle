import {
  animate,
  type MotionStyle,
  type MotionValue,
  useMotionValue,
  usePresence,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { useEffect, useState } from "react";
import { spring } from "@/lib/motion.ts";
import { rightSidebarContentOpacity } from "@/lib/sidebarMotion.ts";

export function useIssueSheetMotion() {
  const reduceMotion = useReducedMotion() === true;
  const [expanded, setExpandedState] = useState(false);
  const openProgress = useMotionValue(0);
  const expandProgress = useMotionValue(0);

  const setExpanded = (next: boolean) => {
    setExpandedState(next);
    const target = next ? 1 : 0;
    if (reduceMotion) expandProgress.jump(target);
    else void animate(expandProgress, target, spring.sidebar);
  };

  return {
    expanded,
    setExpanded,
    openProgress,
    style: {
      "--issue-sheet-open": openProgress,
      "--issue-sheet-expand": expandProgress,
    } as MotionStyle,
  };
}

export function useIssueSheetPresence(openProgress: MotionValue<number>) {
  const [isPresent, safeToRemove] = usePresence();
  const reduceMotion = useReducedMotion() === true;
  const panelX = useTransform(openProgress, (progress) =>
    progress >= 1 ? 0 : `${(1 - progress) * 100}%`,
  );
  const contentOpacity = useTransform(openProgress, rightSidebarContentOpacity);

  useEffect(() => {
    const target = isPresent ? 1 : 0;
    if (reduceMotion) {
      openProgress.jump(target);
      if (!isPresent) safeToRemove();
      return;
    }
    let cancelled = false;
    const controls = animate(openProgress, target, spring.sidebar);
    if (!isPresent) {
      void controls.then(() => {
        if (!cancelled) safeToRemove();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isPresent, reduceMotion, openProgress, safeToRemove]);

  return { isPresent, panelX, contentOpacity };
}
