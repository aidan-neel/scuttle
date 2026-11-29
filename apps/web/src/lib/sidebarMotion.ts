export const COLLAPSED_GUTTER_REM = 0.5;
export const SIDEBAR_CONTENT_FADE_START = 0.4;
export const EXPAND_SLOT_OPEN_AT = 0.6;
export const RIGHT_SIDEBAR_CONTENT_FADE_START = 0.12;
export const RIGHT_SIDEBAR_CONTENT_FADE_END = 0.85;
export const RIGHT_SIDEBAR_SLIDE_PX = 16;
export const RIGHT_SIDEBAR_MIN_MAIN_REM = 22.5;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const snap01 = (value: number) => {
  const clamped = clamp01(value);
  return clamped < 1e-5 ? 0 : clamped > 1 - 1e-5 ? 1 : clamped;
};

export const sidebarFrameWidth = (width: number, progress: number) =>
  `calc(${width * (1 - progress)}px + ${COLLAPSED_GUTTER_REM * progress}rem)`;

export const sidebarContentOpacity = (progress: number) =>
  clamp01((1 - progress) / (1 - SIDEBAR_CONTENT_FADE_START));

export const expandSlotFraction = (progress: number) => clamp01(progress / EXPAND_SLOT_OPEN_AT);

export const expandButtonOpacity = expandSlotFraction;

export const rightSidebarContentWidth = (width: number) =>
  `min(${width}px, max(0px, 100cqi - ${RIGHT_SIDEBAR_MIN_MAIN_REM}rem))`;

export const rightSidebarFrameWidth = (width: number, progress: number) =>
  `calc(${rightSidebarContentWidth(width)} * ${snap01(progress)})`;

export const rightSidebarContentOpacity = (progress: number) =>
  clamp01(
    (progress - RIGHT_SIDEBAR_CONTENT_FADE_START) /
      (RIGHT_SIDEBAR_CONTENT_FADE_END - RIGHT_SIDEBAR_CONTENT_FADE_START),
  );

export const rightSidebarContentX = (progress: number) =>
  (1 - clamp01(progress)) * RIGHT_SIDEBAR_SLIDE_PX;
