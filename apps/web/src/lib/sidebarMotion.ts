const COLLAPSED_GUTTER_REM = 0.5;
export const SIDEBAR_CONTENT_FADE_START = 0.4;
const EXPAND_BUTTON_SHOWN_AT = 0.6;
const RIGHT_SIDEBAR_CONTENT_FADE_START = 0.12;
const RIGHT_SIDEBAR_CONTENT_FADE_END = 0.85;
export const RIGHT_SIDEBAR_SLIDE_PX = 16;
const RIGHT_SIDEBAR_MIN_MAIN_REM = 22.5;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const snap01 = (value: number) => {
  const clamped = clamp01(value);
  return clamped < 1e-5 ? 0 : clamped > 1 - 1e-5 ? 1 : clamped;
};

export const sidebarRailWidth = (width: number, collapsed: boolean) =>
  collapsed ? `${COLLAPSED_GUTTER_REM}rem` : `${width}px`;

/**
 * Moves the canvas from where the committed rail width puts it to where the rail edge is drawn at
 * `progress`, so a toggle lays out once and the canvas glides on the compositor.
 */
export const sidebarCanvasShift = (width: number, progress: number, collapsed: boolean) => {
  const travel = collapsed ? 1 - snap01(progress) : -snap01(progress);
  if (travel === 0) return "none";

  return `translateX(calc((${width}px - ${COLLAPSED_GUTTER_REM}rem) * ${travel}))`;
};

export const sidebarContentOpacity = (progress: number) =>
  clamp01((1 - progress) / (1 - SIDEBAR_CONTENT_FADE_START));

export const expandButtonOpacity = (progress: number) => clamp01(progress / EXPAND_BUTTON_SHOWN_AT);

/** The Expand sidebar slot opens in one step on collapse and closes once the rail has landed open. */
export const expandSlotOpen = (collapsed: boolean, progress: number) =>
  collapsed || snap01(progress) > 0;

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
