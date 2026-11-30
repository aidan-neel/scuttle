export const AUTO_SCROLL_FALLBACK_MS = 500;
export const AT_BOTTOM_PX = 32;

export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  scrollTo(options: { readonly top: number; readonly behavior: "auto" | "smooth" }): void;
  addEventListener(type: "scrollend", listener: () => void): void;
  removeEventListener(type: "scrollend", listener: () => void): void;
}

export const distanceFromBottom = (
  el: Pick<ScrollBox, "scrollTop" | "scrollHeight" | "clientHeight">,
): number => Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);

export interface AutoScroller {
  readonly isActive: () => boolean;
  readonly start: (el: ScrollBox, smooth: boolean) => void;
  readonly follow: (el: ScrollBox) => void;
  readonly cancel: () => void;
}

/**
 * Runs one smooth scroll to the bottom at a time. `scrollend` never fires when nothing moves or
 * the scroll is interrupted, so a timer also ends the run and `onEnd` can snap to the true bottom.
 */
export const makeAutoScroller = (
  onEnd: (el: ScrollBox) => void,
  fallbackMs: number = AUTO_SCROLL_FALLBACK_MS,
): AutoScroller => {
  let stop: (() => void) | null = null;

  const cancel = () => {
    stop?.();
    stop = null;
  };

  const start = (el: ScrollBox, smooth: boolean) => {
    cancel();
    if (!smooth || distanceFromBottom(el) <= AT_BOTTOM_PX) {
      el.scrollTop = el.scrollHeight;
      onEnd(el);
      return;
    }
    const finish = () => {
      cancel();
      onEnd(el);
    };
    const timer = setTimeout(finish, fallbackMs);
    el.addEventListener("scrollend", finish);
    stop = () => {
      clearTimeout(timer);
      el.removeEventListener("scrollend", finish);
    };
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const follow = (el: ScrollBox) => {
    if (stop === null) el.scrollTop = el.scrollHeight;
    else el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return { isActive: () => stop !== null, start, follow, cancel };
};
