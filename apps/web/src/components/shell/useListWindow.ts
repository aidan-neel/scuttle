import { type RefObject, useLayoutEffect, useState } from "react";

const INITIAL_WINDOW = 24;

export interface ListWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly paddingTop: number;
  readonly paddingBottom: number;
}

export interface UseListWindowOptions {
  readonly count: number;
  readonly rowStride?: number;
  readonly rowHeights?: ReadonlyArray<number>;
  readonly rowGap?: number;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly listRef: RefObject<HTMLElement | null>;
  readonly overscan?: number;
  readonly enabled?: boolean;
}

export function computeListWindow(
  scrollTop: number,
  viewportHeight: number,
  listOffsetTop: number,
  count: number,
  rowStride: number,
  overscan: number,
): { readonly startIndex: number; readonly endIndex: number } {
  if (count <= 0 || rowStride <= 0) return { startIndex: 0, endIndex: 0 };
  const pad = Math.max(0, overscan);
  const top = Math.max(0, scrollTop - listOffsetTop);
  const bottom = Math.max(0, scrollTop + Math.max(0, viewportHeight) - listOffsetTop);
  const startIndex = Math.max(0, Math.min(count, Math.floor(top / rowStride) - pad));
  const endIndex = Math.max(startIndex, Math.min(count, Math.ceil(bottom / rowStride) + pad));
  return { startIndex, endIndex };
}

export function computeVariableListWindow(
  scrollTop: number,
  viewportHeight: number,
  listOffsetTop: number,
  offsets: Float64Array | ReadonlyArray<number>,
  totalHeight: number,
  overscan: number,
): ListWindow {
  const count = offsets.length - 1;
  if (count <= 0 || totalHeight <= 0) {
    return { startIndex: 0, endIndex: 0, paddingTop: 0, paddingBottom: 0 };
  }
  const pad = Math.max(0, overscan);
  const top = Math.max(0, scrollTop - listOffsetTop);
  const bottom = Math.max(0, scrollTop + Math.max(0, viewportHeight) - listOffsetTop);

  let rawStart: number;
  if (top >= totalHeight) {
    const avgHeight = totalHeight / count;
    rawStart = count + Math.floor((top - totalHeight) / avgHeight);
  } else {
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((offsets[mid] ?? 0) <= top) lo = mid;
      else hi = mid - 1;
    }
    rawStart = lo;
  }

  let rawEnd: number;
  if (bottom <= 0) {
    rawEnd = 0;
  } else if (bottom >= totalHeight) {
    rawEnd = count;
  } else {
    let lo = 1;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((offsets[mid] ?? 0) >= bottom) hi = mid;
      else lo = mid + 1;
    }
    rawEnd = lo;
  }

  const startIndex = Math.max(0, Math.min(count, rawStart - pad));
  const endIndex = Math.max(startIndex, Math.min(count, rawEnd + pad));
  const paddingTop = offsets[startIndex] ?? 0;
  const paddingBottom = Math.max(0, totalHeight - (offsets[endIndex] ?? totalHeight));
  return { startIndex, endIndex, paddingTop, paddingBottom };
}

function buildRowOffsets(
  rowHeights: ReadonlyArray<number>,
  count: number,
  rowGap: number,
): Float64Array {
  const offsets = new Float64Array(count + 1);
  const gap = Math.max(0, rowGap);
  let acc = 0;
  for (let i = 0; i < count; i += 1) {
    offsets[i] = acc;
    acc += Math.max(0, rowHeights[i] ?? 0);
    if (i < count - 1) acc += gap;
  }
  offsets[count] = acc;
  return offsets;
}

export function useListWindow({
  count,
  rowStride = 0,
  rowHeights,
  rowGap = 0,
  scrollRef,
  listRef,
  overscan = 8,
  enabled = true,
}: UseListWindowOptions): ListWindow {
  const effectiveCount = rowHeights !== undefined ? Math.min(count, rowHeights.length) : count;
  const offsets =
    rowHeights !== undefined ? buildRowOffsets(rowHeights, effectiveCount, rowGap) : null;
  const totalHeight = offsets !== null ? (offsets[effectiveCount] ?? 0) : 0;

  const [range, setRange] = useState(() => ({
    startIndex: 0,
    endIndex: Math.min(effectiveCount, INITIAL_WINDOW),
  }));

  useLayoutEffect(() => {
    if (!enabled) return;
    const scrollEl = scrollRef.current;
    const listEl = listRef.current;
    if (scrollEl === null || listEl === null) return;

    const measure = () => {
      const offset =
        listEl === scrollEl
          ? 0
          : listEl.getBoundingClientRect().top -
            scrollEl.getBoundingClientRect().top +
            scrollEl.scrollTop;
      const next =
        offsets !== null
          ? computeVariableListWindow(
              scrollEl.scrollTop,
              scrollEl.clientHeight,
              offset,
              offsets,
              totalHeight,
              overscan,
            )
          : computeListWindow(
              scrollEl.scrollTop,
              scrollEl.clientHeight,
              offset,
              effectiveCount,
              rowStride,
              overscan,
            );
      setRange((p) =>
        p.startIndex === next.startIndex && p.endIndex === next.endIndex
          ? p
          : { startIndex: next.startIndex, endIndex: next.endIndex },
      );
    };

    measure();
    let frameId: number | null = null;
    const onSchedule = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        measure();
      });
    };

    scrollEl.addEventListener("scroll", onSchedule, { passive: true });
    const observer = new ResizeObserver(onSchedule);
    observer.observe(scrollEl);
    if (listEl !== scrollEl) {
      observer.observe(listEl);
    }
    const firstChild = scrollEl.firstElementChild;
    if (firstChild !== null && firstChild !== scrollEl && firstChild !== listEl) {
      observer.observe(firstChild);
    }
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      scrollEl.removeEventListener("scroll", onSchedule);
      observer.disconnect();
    };
  }, [effectiveCount, enabled, listRef, offsets, overscan, rowStride, scrollRef, totalHeight]);

  if (!enabled || effectiveCount <= 0 || (offsets !== null ? totalHeight <= 0 : rowStride <= 0)) {
    return { startIndex: 0, endIndex: 0, paddingTop: 0, paddingBottom: 0 };
  }
  const endIndex = Math.min(effectiveCount, range.endIndex);
  const startIndex = Math.min(endIndex, Math.max(0, range.startIndex));
  if (offsets !== null) {
    return {
      startIndex,
      endIndex,
      paddingTop: offsets[startIndex] ?? 0,
      paddingBottom: Math.max(0, totalHeight - (offsets[endIndex] ?? totalHeight)),
    };
  }
  return {
    startIndex,
    endIndex,
    paddingTop: startIndex * rowStride,
    paddingBottom: (effectiveCount - endIndex) * rowStride,
  };
}
