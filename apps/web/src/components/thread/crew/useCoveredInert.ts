import { type RefObject, useEffect } from "react";
import { FOCUSABLE, handFocusOn } from "./railFocus.ts";

const COVERED = 0.5;

/** The overlay's untransformed box as margins inside `root`, so a slide never skews it. */
const insetWithin = (root: HTMLElement, overlay: HTMLElement) =>
  [
    overlay.offsetTop,
    root.clientWidth - overlay.offsetLeft - overlay.offsetWidth,
    root.clientHeight - overlay.offsetTop - overlay.offsetHeight,
    overlay.offsetLeft,
  ]
    .map((gap) => `${-Math.max(0, Math.round(gap))}px`)
    .join(" ");

/**
 * Takes the controls an overlay mostly hides out of the Tab order while it is open, so the
 * keyboard never lands on something the reader cannot see. Focus on a control that goes under
 * moves on to the nearest visible one. Coverage is checked again on resize, and for any control
 * that takes focus without having been seen yet, at most once a frame and only when the covered
 * box moved. Only marks controls it found interactive, and gives back exactly those.
 */
export function useCoveredInert(
  cover: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    const overlay = cover.current;
    const scope = content.current;
    const root = scope?.parentElement;
    if (!active || overlay === null || scope === null || !(root instanceof HTMLElement)) return;
    if (overlay.offsetParent !== root) return;

    const marked = new Set<Element>();
    const settle = (entries: ReadonlyArray<IntersectionObserverEntry>) => {
      let stranded: Element | null = null;
      for (const { target, intersectionRatio } of entries) {
        const hidden = intersectionRatio >= COVERED;
        if (hidden === marked.has(target)) continue;
        if (!hidden) {
          marked.delete(target);
          target.removeAttribute("inert");
          continue;
        }
        if (target.hasAttribute("inert")) continue;
        if (target.contains(document.activeElement)) stranded = target;
        marked.add(target);
        target.setAttribute("inert", "");
      }
      if (stranded !== null) handFocusOn(stranded, scope);
    };

    const release = () => {
      for (const el of marked) el.removeAttribute("inert");
      marked.clear();
    };

    let watcher: IntersectionObserver | null = null;
    let margin: string | null = null;
    const observeWithin = (node: Element) => {
      if (watcher === null) return;
      if (node.matches(FOCUSABLE)) watcher.observe(node);
      for (const el of node.querySelectorAll(FOCUSABLE)) watcher.observe(el);
    };
    // Docked beside the content, the overlay covers none of it, so nothing is watched.
    const watch = () => {
      const floating = getComputedStyle(overlay).position === "absolute";
      const rootMargin = floating ? insetWithin(root, overlay) : null;
      if (rootMargin === margin) return;
      margin = rootMargin;
      watcher?.disconnect();
      watcher = null;
      if (rootMargin === null) {
        release();
        return;
      }
      watcher = new IntersectionObserver(settle, { root, rootMargin, threshold: [0, COVERED] });
      observeWithin(scope);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Element && scope.contains(event.target)) {
        watcher?.observe(event.target);
      }
    };

    let frame = 0;
    const scheduleWatch = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        watch();
      });
    };

    const additions = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element) observeWithin(node);
        }
      }
    });
    const resizes = new ResizeObserver(scheduleWatch);
    resizes.observe(overlay);
    resizes.observe(root);
    additions.observe(scope, { childList: true, subtree: true });
    document.addEventListener("focusin", onFocusIn);
    watch();

    return () => {
      resizes.disconnect();
      additions.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      cancelAnimationFrame(frame);
      watcher?.disconnect();
      release();
    };
  }, [active, content, cover]);
}
