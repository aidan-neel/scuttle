import { useRef, useState } from "react";
import {
  clampSidebarWidth,
  type PaneWidthBounds,
  parseStoredSidebarWidth,
} from "@/components/preview/sidebarModel.ts";

const REVIEW_DETAIL = { min: 460, max: 1280, initial: 800, step: 16 } as const;
const LIST_MIN_WIDTH = 380;
const STORAGE_KEY = "scuttle.reviews-detail-width.v1";

export const reviewDetailBounds = (rowWidth: number | null): PaneWidthBounds => {
  if (rowWidth === null) return REVIEW_DETAIL;
  const room = Math.floor(rowWidth - LIST_MIN_WIDTH);
  return { ...REVIEW_DETAIL, max: Math.max(REVIEW_DETAIL.min, Math.min(REVIEW_DETAIL.max, room)) };
};

export const reviewFitsSplit = (rowWidth: number | null): boolean =>
  rowWidth === null || rowWidth >= REVIEW_DETAIL.min + LIST_MIN_WIDTH;

const readWidth = (): number => {
  try {
    return parseStoredSidebarWidth(localStorage.getItem(STORAGE_KEY), REVIEW_DETAIL);
  } catch {
    return REVIEW_DETAIL.initial;
  }
};

const writeWidth = (width: number) => {
  try {
    localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    return;
  }
};

export function useReviewDetailWidth() {
  const [width, setWidth] = useState(readWidth);
  const latest = useRef(width);

  const resize = (next: number) => {
    latest.current = clampSidebarWidth(next, REVIEW_DETAIL);
    setWidth(latest.current);
  };

  return {
    width,
    resize,
    commit: () => writeWidth(latest.current),
    reset: () => {
      resize(REVIEW_DETAIL.initial);
      writeWidth(REVIEW_DETAIL.initial);
    },
  };
}
