const COMPOSER_DOCK = ":scope > .composer-dock";

/**
 * What resizes the transcript in the commit that changes it: its own content, and the composer
 * dock below it, which shares its parent.
 */
export const settleWatchTargets = (scroller: HTMLElement): ReadonlyArray<HTMLElement> => {
  const dock = scroller.parentElement?.parentElement?.querySelector<HTMLElement>(COMPOSER_DOCK);
  return dock === null || dock === undefined ? [scroller] : [scroller, dock];
};
