const DEFAULT_ROOT_FONT_SIZE_PX = 16;

let cachedRootFontSizePx: number | null = null;
let watchingResize = false;

const readRootFontSizePx = (): number => {
  const parsed = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ROOT_FONT_SIZE_PX;
};

const watchResize = () => {
  if (watchingResize) return;
  watchingResize = true;
  window.addEventListener(
    "resize",
    () => {
      cachedRootFontSizePx = null;
    },
    { passive: true },
  );
};

/** Drops the cached size after a settings change or test that rewrites the root font size. */
export const resetRootFontSizeCache = (): void => {
  cachedRootFontSizePx = null;
};

/**
 * The root font size, read once per change instead of once per rem conversion. A window resize
 * clears it, so a changed scale is picked up on the next conversion.
 */
export const getRootFontSizePx = (): number => {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return DEFAULT_ROOT_FONT_SIZE_PX;
  }

  watchResize();
  cachedRootFontSizePx ??= readRootFontSizePx();

  return cachedRootFontSizePx;
};

export const remToPx = (rem: number): number => rem * getRootFontSizePx();
