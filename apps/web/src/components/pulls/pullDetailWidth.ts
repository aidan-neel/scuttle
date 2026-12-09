import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  clampSidebarWidth,
  type PaneWidthBounds,
  parseStoredSidebarWidth,
} from "@/components/preview/sidebarModel.ts";

export const PULL_DETAIL = { min: 420, max: 1040, initial: 600, step: 16 } as const;

export const PULL_DETAIL_STORAGE_KEY = "scuttle.pulls-detail-width.v2";
const LEGACY_STORAGE_KEY = "scuttle.pulls-detail-width.v1";
const DETAIL_SHARE_OF_ROW = 0.72;
const LIST_MIN_WIDTH = 360;

export const pullDetailBounds = (rowWidth: number | null): PaneWidthBounds => {
  if (rowWidth === null) return PULL_DETAIL;
  const room = Math.floor(Math.min(rowWidth * DETAIL_SHARE_OF_ROW, rowWidth - LIST_MIN_WIDTH));
  return { ...PULL_DETAIL, max: Math.max(PULL_DETAIL.min, Math.min(PULL_DETAIL.max, room)) };
};

export const fitsSplit = (rowWidth: number | null): boolean =>
  rowWidth === null || rowWidth >= PULL_DETAIL.min + LIST_MIN_WIDTH;

export const parsePullDetailWidth = (stored: string | null, legacy: string | null): number => {
  if (stored !== null) return parseStoredSidebarWidth(stored, PULL_DETAIL);
  const previous = parseStoredSidebarWidth(legacy, PULL_DETAIL);
  return previous > PULL_DETAIL.initial ? previous : PULL_DETAIL.initial;
};

const readPullDetailWidth = (): number => {
  try {
    return parsePullDetailWidth(
      localStorage.getItem(PULL_DETAIL_STORAGE_KEY),
      localStorage.getItem(LEGACY_STORAGE_KEY),
    );
  } catch {
    return PULL_DETAIL.initial;
  }
};

const writePullDetailWidth = (width: number) => {
  try {
    localStorage.setItem(PULL_DETAIL_STORAGE_KEY, String(width));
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

const exactWidth = (width: number | null) => width;

/**
 * The element's width, re-rendering only when `bucket` maps a new width to a new value. Pass a
 * coarse bucket, such as `fitsSplit`, while nothing reads the exact width.
 */
export function useElementWidth(
  element: RefObject<HTMLElement | null>,
  bucket: (width: number | null) => unknown = exactWidth,
): number | null {
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return;
    let shown: { readonly key: unknown } | null = null;
    const measure = (px: number) => {
      const next = px > 0 ? px : null;
      const key = bucket(next);
      if (shown !== null && Object.is(shown.key, key)) return;
      shown = { key };
      setWidth(next);
    };
    measure(target.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) =>
      measure(entry?.borderBoxSize[0]?.inlineSize ?? 0),
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [bucket, element]);

  return width;
}
