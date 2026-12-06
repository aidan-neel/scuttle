import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  clampSidebarWidth,
  type PaneWidthBounds,
  parseStoredSidebarWidth,
} from "@/components/preview/sidebarModel.ts";

export const PULL_DETAIL = { min: 320, max: 720, initial: 400, step: 16 } as const;

const STORAGE_KEY = "scuttle.pulls-detail-width.v1";
const DETAIL_SHARE_OF_ROW = 0.6;

export const pullDetailBounds = (rowWidth: number | null): PaneWidthBounds => {
  if (rowWidth === null) return PULL_DETAIL;
  const roomy = Math.floor(rowWidth * DETAIL_SHARE_OF_ROW);
  return { ...PULL_DETAIL, max: Math.max(PULL_DETAIL.min, Math.min(PULL_DETAIL.max, roomy)) };
};

const readPullDetailWidth = (): number => {
  try {
    return parseStoredSidebarWidth(localStorage.getItem(STORAGE_KEY), PULL_DETAIL);
  } catch {
    return PULL_DETAIL.initial;
  }
};

const writePullDetailWidth = (width: number) => {
  try {
    localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    return;
  }
};

export function usePullDetailWidth() {
  const [width, setWidth] = useState(readPullDetailWidth);
  const latest = useRef(width);

  const resize = (next: number) => {
    const clamped = clampSidebarWidth(next, PULL_DETAIL);
    latest.current = clamped;
    setWidth(clamped);
  };

  return {
    width,
    resize,
    commit: () => writePullDetailWidth(latest.current),
    reset: () => {
      resize(PULL_DETAIL.initial);
      writePullDetailWidth(PULL_DETAIL.initial);
    },
  };
}

export function useElementWidth(element: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return;
    const measure = (px: number) => setWidth(px > 0 ? px : null);
    measure(target.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) =>
      measure(entry?.borderBoxSize[0]?.inlineSize ?? 0),
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);

  return width;
}
